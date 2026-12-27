"""POST /tickets/{ticket_id}/validate: ingreso atómico, idempotente y anti-IDOR.

Orden determinístico (openapi.yaml, operationId validateTicket):
  1. Formato de `ticket_id` y payload.                     400
  2. Curso en quickpass_courses.                           404 / 409 COURSE_ARCHIVED
  3. UpdateItem condicional en quickpass_tickets.          200 / 404 / 403 / 409
"""

from botocore.exceptions import ClientError

from shared import config, dynamo, log, projections, validation
from shared.auth import STAFF
from shared.errors import ApiError, ticket_conflict
from shared.http import Request, Route, create_handler


def _get_course(org_id: str, course_id: str) -> dict:
    """Lectura consistente: archivar un curso bloquea la puerta de inmediato."""
    response = dynamo.client.get_item(
        TableName=config.COURSES_TABLE,
        Key=dynamo.to_item({"org_id": org_id, "course_id": course_id}),
        ProjectionExpression="course_name, #status",
        ExpressionAttributeNames={"#status": "status"},
        ConsistentRead=True,
    )
    course = dynamo.from_item(response.get("Item"))
    if course is None:
        raise ApiError("COURSE_NOT_FOUND", f"El evento {course_id} no existe en tu organización.")
    if course.get("status") == config.COURSE_ARCHIVED:
        raise ApiError(
            "COURSE_ARCHIVED", f"El evento {course_id} está archivado y no admite nuevos ingresos."
        )
    return course


def _check_in(
    ticket_id: str, org_id: str, operator_id: str, course_id: str, session_id: str, scan_id: str
) -> dict:
    """registrado → ingresado en una sola escritura. DynamoDB decide la carrera (RN-02)."""
    response = dynamo.with_conflict_retry(
        lambda: dynamo.client.update_item(
            TableName=config.TICKETS_TABLE,
            Key=dynamo.to_item({"ticket_id": ticket_id}),
            UpdateExpression=(
                "SET #status = :ingresado, checked_in_at = :now, "
                "operator_id = :operator, scan_id = :scan"
            ),
            ConditionExpression=(
                "org_id = :org AND #status = :registrado "
                "AND course_id = :course AND session_id = :session"
            ),
            ExpressionAttributeNames={"#status": "status"},
            ExpressionAttributeValues=dynamo.to_item(
                {
                    ":ingresado": config.STATUS_CHECKED_IN,
                    ":registrado": config.STATUS_REGISTERED,
                    ":now": config.to_iso(config.utc_now()),
                    ":operator": operator_id,
                    ":scan": scan_id,
                    ":org": org_id,
                    ":course": course_id,
                    ":session": session_id,
                }
            ),
            ReturnValues="ALL_NEW",
            ReturnValuesOnConditionCheckFailure="ALL_OLD",
        )
    )
    return dynamo.from_item(response["Attributes"])


def _explain_rejection(
    item: dict | None, ticket_id: str, org_id: str, course_id: str, session_id: str, scan_id: str
) -> dict:
    """Traduce el ítem devuelto por ALL_OLD. Devuelve el pase si es un reintento idempotente."""
    if item is None:
        raise ApiError("TICKET_NOT_FOUND", f"No se encontró un pase con el código {ticket_id}.")
    if item.get("org_id") != org_id:
        raise ApiError(
            "FORBIDDEN_ORG",
            "Este pase pertenece a otra organización y no puede validarse desde tu cuenta.",
        )

    status = item["status"]
    if status == config.STATUS_CANCELLED:
        raise ticket_conflict(
            "TICKET_CANCELLED", "Este pase se encuentra anulado y no tiene acceso permitido.", item
        )

    same_session = item["course_id"] == course_id and item["session_id"] == session_id
    if status == config.STATUS_CHECKED_IN:
        if same_session and item.get("scan_id") == scan_id:
            return item
        raise ticket_conflict("ALREADY_USED", "Este pase ya fue ingresado anteriormente.", item)

    raise ticket_conflict(
        "WRONG_SESSION",
        f"El pase pertenece a {item['course_id']} / {item['session_id']}, "
        f"no a la sesión activa {course_id} / {session_id}.",
        item,
    )


def validate_ticket(request: Request) -> tuple[int, dict]:
    identity = request.identity
    ticket_id = validation.ticket_id(request.path("ticket_id"))
    request.log_fields["ticket_ref"] = log.ticket_ref(ticket_id)

    body = request.json()
    course_id = validation.course_id(body.get("course_id"))
    session_id = validation.session_id(body.get("session_id"))
    # Sin scan_id del cliente, este evita un ALREADY_USED falso si el SDK reintenta la escritura.
    scan_id = validation.scan_id(body) or f"srv-{request.request_id}"

    course = _get_course(identity.org_id, course_id)
    try:
        item = _check_in(
            ticket_id, identity.org_id, identity.operator_id, course_id, session_id, scan_id
        )
    except ClientError as error:
        if dynamo.error_code(error) != "ConditionalCheckFailedException":
            raise
        item = _explain_rejection(
            dynamo.from_item(error.response.get("Item")),
            ticket_id,
            identity.org_id,
            course_id,
            session_id,
            scan_id,
        )
    return 200, projections.validated_ticket(item, course.get("course_name"))


lambda_handler = create_handler(
    {("POST", "/tickets/{ticket_id}/validate"): Route(validate_ticket, roles=STAFF)}
)
