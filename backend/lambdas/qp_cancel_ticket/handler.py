"""PATCH /tickets/{ticket_id}/cancel: anula un pase y libera su candado. Solo Organizador."""

from botocore.exceptions import ClientError

from shared import config, dynamo, log, projections, validation
from shared.auth import ORGANIZER
from shared.errors import ApiError, ticket_conflict
from shared.http import Request, Route, create_handler

_FAILED = "ConditionalCheckFailed"


def _require_cancellable(item: dict | None, ticket_id: str, org_id: str) -> dict:
    """Solo un pase `registrado` de la propia organización se puede anular (RN-01, RN-09)."""
    if item is None:
        raise ApiError("TICKET_NOT_FOUND", f"No se encontró un pase con el código {ticket_id}.")
    if item.get("org_id") != org_id:
        raise ApiError(
            "FORBIDDEN_ORG",
            "Este pase pertenece a otra organización y no puede anularse desde tu cuenta.",
        )
    if item["status"] == config.STATUS_CHECKED_IN:
        raise ticket_conflict(
            "ALREADY_USED", "No se puede anular un pase que ya registró ingreso.", item
        )
    if item["status"] == config.STATUS_CANCELLED:
        raise ticket_conflict("ALREADY_CANCELLED", "Este pase ya se encuentra anulado.", item)
    return item


def _update_operation(item: dict, changes: dict) -> dict:
    """registrado → anulado, sin tocar `operator_id` (RF-04)."""
    return {
        "TableName": config.TICKETS_TABLE,
        "Key": dynamo.to_item({"ticket_id": item["ticket_id"]}),
        "UpdateExpression": "SET #status = :anulado, cancelled_at = :now, cancelled_by = :by",
        "ConditionExpression": "org_id = :org AND #status = :registrado",
        "ExpressionAttributeNames": {"#status": "status"},
        "ExpressionAttributeValues": dynamo.to_item(
            {
                ":anulado": changes["status"],
                ":now": changes["cancelled_at"],
                ":by": changes["cancelled_by"],
                ":org": item["org_id"],
                ":registrado": config.STATUS_REGISTERED,
            }
        ),
        "ReturnValuesOnConditionCheckFailure": "ALL_OLD",
    }


def _delete_lock_operation(item: dict) -> dict:
    """Borra el candado solo si aún protege este pase, nunca el de una reinscripción."""
    return {
        "TableName": config.TICKETS_TABLE,
        "Key": dynamo.to_item({"ticket_id": item["lock_pk"]}),
        "ConditionExpression": "attribute_not_exists(ticket_id) OR ticket_id_ref = :ticket",
        "ExpressionAttributeValues": dynamo.to_item({":ticket": item["ticket_id"]}),
    }


def _raise_rejection(current: dict | None, item: dict) -> None:
    """Otra operación se adelantó: el error sale del estado vigente, no del leído antes."""
    _require_cancellable(current, item["ticket_id"], item["org_id"])
    raise RuntimeError("La anulación fue rechazada sin una causa conocida")


def _cancel(item: dict, changes: dict) -> None:
    update = _update_operation(item, changes)
    operations = [{"Update": update}, {"Delete": _delete_lock_operation(item)}]
    try:
        dynamo.with_conflict_retry(
            lambda: dynamo.client.transact_write_items(TransactItems=operations)
        )
        return
    except ClientError as error:
        failed = dynamo.cancellation_codes(error)
        if _FAILED not in failed:
            raise
        if failed[0] == _FAILED:
            _raise_rejection(dynamo.cancellation_item(error, 0), item)

    # Solo falló el borrado: el candado ya protege otro pase. Se anula este sin tocarlo.
    try:
        dynamo.with_conflict_retry(lambda: dynamo.client.update_item(**update))
    except ClientError as error:
        if dynamo.error_code(error) != "ConditionalCheckFailedException":
            raise
        current = dynamo.from_item(error.response.get("Item"))
        # Un reintento del SDK puede encontrar la escritura que él mismo ya aplicó.
        if current is None or not changes.items() <= current.items():
            _raise_rejection(current, item)


def cancel_ticket(request: Request) -> tuple[int, dict]:
    identity = request.identity
    ticket_id = validation.ticket_id(request.path("ticket_id"))
    request.log_fields["ticket_ref"] = log.ticket_ref(ticket_id)

    item = _require_cancellable(
        dynamo.get_item(config.TICKETS_TABLE, {"ticket_id": ticket_id}), ticket_id, identity.org_id
    )
    changes = {
        "status": config.STATUS_CANCELLED,
        "cancelled_at": config.to_iso(config.utc_now()),
        "cancelled_by": identity.operator_id,
    }
    _cancel(item, changes)
    # Una transacción no devuelve el ítem nuevo; se combina el leído con los cambios.
    return 200, projections.ticket({**item, **changes})


lambda_handler = create_handler(
    {("PATCH", "/tickets/{ticket_id}/cancel"): Route(cancel_ticket, roles=frozenset({ORGANIZER}))}
)
