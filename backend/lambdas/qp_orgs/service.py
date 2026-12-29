"""Alta de cuentas: Cognito y DynamoDB quedan completos, o se deshace lo creado."""

import time
from collections.abc import Callable

from botocore.exceptions import ClientError

from lambdas.qp_orgs import cognito
from shared import config, dynamo, log
from shared.http import Request

ROLLBACK_ATTEMPTS = 3
# Reserva para deshacer: un paso (4,5 s) más un borrado (4,5 s) antes de que AWS corte la Lambda.
RESERVE_SECONDS = 10
DELETE_SECONDS = 4.5


class AccountError(Exception):
    """El alta falló por una causa interna."""


def create_account(request: Request, *, email: str, password: str, group: str, item: dict) -> None:
    """Crea la cuenta y guarda `item` (#PROFILE u #OPERATOR#…) en quickpass_courses.

    El rollback solo alcanza a la cuenta que creó esta llamada: si `create_user` falla porque el
    correo ya existía, no hay nada que deshacer y la cuenta anterior no se toca.
    """
    _require_time(request)
    try:
        username = cognito.create_user(email, item["org_id"], item["operator_id"])
    except cognito.UnconfirmedUserError:
        _log_failure(request, "COGNITO_CREATE_UNCONFIRMED", item)
        raise

    steps: list[Callable[[], None]] = [
        lambda: cognito.set_password(username, password),
        lambda: cognito.add_to_group(username, group),
        lambda: _save(item),
    ]
    try:
        for step in steps:
            _require_time(request)
            step()
    except Exception as error:
        if not _rollback(request, username):
            # Con el User Pool correcto es un UUID; nunca se registra si fuera un correo.
            user_sub = None if "@" in username else username
            _log_failure(request, "ROLLBACK_FAILED", item, user_sub=user_sub)
            raise AccountError("La cuenta quedó incompleta") from error
        raise


def _require_time(request: Request) -> None:
    if request.remaining_seconds() < RESERVE_SECONDS:
        raise AccountError("Sin tiempo suficiente para continuar y poder deshacer")


def _save(item: dict) -> None:
    try:
        dynamo.client.put_item(
            TableName=config.COURSES_TABLE,
            Item=dynamo.to_item(item),
            ConditionExpression="attribute_not_exists(org_id)",
            ReturnValuesOnConditionCheckFailure="ALL_OLD",
        )
    except ClientError as error:
        # Un ítem idéntico es la escritura propia que el SDK reintentó.
        if dynamo.from_item(error.response.get("Item")) != item:
            raise


def _rollback(request: Request, username: str) -> bool:
    for attempt in range(ROLLBACK_ATTEMPTS):
        if attempt:
            if request.remaining_seconds() < DELETE_SECONDS:
                break
            time.sleep(0.2 * attempt)
        try:
            cognito.delete_user(username)
            return True
        except Exception:  # noqa: S112, BLE001 - todo fallo se reintenta y termina en alarma
            continue
    return False


def _log_failure(request: Request, event: str, item: dict, **fields) -> None:
    """Evento con alarma en CloudWatch: hay una cuenta que revisar a mano."""
    log.emit("ERROR", event, request_id=request.request_id, org_id=item["org_id"], **fields)
