"""POST /tickets: emite un pase con candado anti-duplicado. Exclusivo del Organizador.

El pase y su candado ENR#<hash> se escriben en una sola transacción, así que dos registros
simultáneos del mismo asistente nunca producen dos pases (RN-06).
"""

from datetime import datetime

from botocore.exceptions import ClientError

from shared import config, dynamo, ids, log, projections, validation
from shared.auth import ORGANIZER, Identity
from shared.errors import ApiError, ticket_conflict
from shared.http import Request, Route, create_handler

ATTEMPTS = 3
_FAILED = "ConditionalCheckFailed"


def _get_course(org_id: str, course_id: str, session_id: str) -> dict:
    course = dynamo.get_item(
        config.COURSES_TABLE,
        {"org_id": org_id, "course_id": course_id},
        fields=("course_name", "status", "sessions"),
    )
    if course is None:
        raise ApiError(
            "COURSE_NOT_FOUND",
            f"El evento {course_id} no existe en tu organización. Créalo primero en Mis eventos.",
        )
    if course["status"] == config.COURSE_ARCHIVED:
        raise ApiError(
            "COURSE_ARCHIVED",
            f'El evento {course_id} está archivado. Reactívalo en "Mis eventos" '
            "para emitir nuevos pases.",
        )
    if session_id not in course["sessions"]:
        raise ApiError(
            "SESSION_NOT_FOUND",
            f"La sesión {session_id} no existe en {course_id}. "
            'Agrégala primero desde "Mis eventos".',
        )
    return course


def _read_payload(body: dict) -> dict:
    values = {
        "course_id": validation.course_id(body.get("course_id")),
        "session_id": validation.session_id(body.get("session_id")),
        "attendee_id": validation.attendee_id(body.get("attendee_id")),
        "attendee_name": validation.text(
            body.get("attendee_name"),
            2,
            120,
            "attendee_name debe tener entre 2 y 120 caracteres.",
        ),
    }
    validation.privacy_accepted(body.get("privacy_accepted"))
    return values


def _build_ticket(identity: Identity, values: dict, course_name: str, now: datetime) -> dict:
    """Atributos del pase, salvo `ticket_id`. `org_course_pk` lo incluye en el Sparse GSI."""
    timestamp = config.to_iso(now)
    return {
        **values,
        "org_id": identity.org_id,
        "org_course_pk": f"{identity.org_id}#{values['course_id']}",
        "course_name": course_name,
        "status": config.STATUS_REGISTERED,
        "lock_pk": ids.lock_pk(
            identity.org_id, values["course_id"], values["session_id"], values["attendee_id"]
        ),
        "privacy_accepted_at": timestamp,
        "created_at": timestamp,
        "expires_at": config.expires_at(now),
    }


def _write(ticket: dict, now: datetime) -> None:
    """Pase y candado juntos o ninguno.

    botocore genera un ClientRequestToken por llamada y lo conserva en sus reintentos: si la
    respuesta se pierde, DynamoDB reconoce la transacción y no informa un duplicado falso.
    """
    # Sin org_course_pk ni session_id, el candado queda fuera del Sparse GSI.
    lock = {
        "ticket_id": ticket["lock_pk"],
        "ticket_id_ref": ticket["ticket_id"],
        "expires_at": ticket["expires_at"],
    }
    operations = [
        {
            "Put": {
                "TableName": config.TICKETS_TABLE,
                "Item": dynamo.to_item(ticket),
                "ConditionExpression": "attribute_not_exists(ticket_id)",
            }
        },
        {
            "Put": {
                "TableName": config.TICKETS_TABLE,
                "Item": dynamo.to_item(lock),
                # Un candado vencido no bloquea, aunque el TTL aún no lo haya borrado.
                "ConditionExpression": "attribute_not_exists(ticket_id) OR expires_at <= :now",
                "ExpressionAttributeValues": dynamo.to_item({":now": int(now.timestamp())}),
                "ReturnValuesOnConditionCheckFailure": "ALL_OLD",
            }
        },
    ]
    dynamo.with_conflict_retry(lambda: dynamo.client.transact_write_items(TransactItems=operations))


def _raise_if_enrolled(lock: dict | None, ticket: dict) -> None:
    """409 si el candado protege un pase activo. No hace nada si acaba de ser liberado."""
    lock = lock or dynamo.get_item(config.TICKETS_TABLE, {"ticket_id": ticket["lock_pk"]})
    if lock is None:
        return
    existing_id = lock["ticket_id_ref"]
    message = (
        f"El asistente {ticket['attendee_id']} ya tiene un pase activo en "
        f"{ticket['course_id']} / {ticket['session_id']}."
    )
    existing = dynamo.get_item(
        config.TICKETS_TABLE,
        {"ticket_id": existing_id},
        fields=("status", "course_id", "session_id", "checked_in_at"),
    )
    if existing is None:
        raise ApiError("DUPLICATE_ENROLLMENT", message, existing_ticket_id=existing_id)
    if existing["status"] != config.STATUS_CANCELLED:
        raise ticket_conflict(
            "DUPLICATE_ENROLLMENT", message, existing, existing_ticket_id=existing_id
        )


def register_ticket(request: Request) -> tuple[int, dict]:
    identity = request.identity
    values = _read_payload(request.json())
    course = _get_course(identity.org_id, values["course_id"], values["session_id"])

    now = config.utc_now()
    ticket = _build_ticket(identity, values, course["course_name"], now)
    for _ in range(ATTEMPTS):
        ticket["ticket_id"] = ids.new_ticket_id()
        try:
            _write(ticket, now)
        except ClientError as error:
            failed = dynamo.cancellation_codes(error)
            if _FAILED not in failed:
                raise
            # Si solo falló el pase, el código ya existía: el siguiente intento genera otro.
            if failed[1] == _FAILED:
                _raise_if_enrolled(dynamo.cancellation_item(error, 1), ticket)
        else:
            request.log_fields["ticket_ref"] = log.ticket_ref(ticket["ticket_id"])
            return 201, projections.ticket(ticket)
    raise RuntimeError("No se pudo emitir el pase tras varios intentos")


lambda_handler = create_handler(
    {("POST", "/tickets"): Route(register_ticket, roles=frozenset({ORGANIZER}))}
)
