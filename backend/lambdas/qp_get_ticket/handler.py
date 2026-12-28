"""GET /tickets/{ticket_id}: consulta pública del pase, sin autenticación.

Lee solo los campos de `PublicTicket`. La política IAM exige esa proyección, así que DynamoDB
nunca entrega el correo ni el documento del asistente a esta Lambda (RN-03).
"""

from shared import config, dynamo, log, projections, validation
from shared.errors import ApiError
from shared.http import Request, Route, create_handler


def get_ticket(request: Request) -> tuple[int, dict]:
    ticket_id = validation.ticket_id(request.path("ticket_id"))
    request.log_fields["ticket_ref"] = log.ticket_ref(ticket_id)

    item = dynamo.get_item(
        config.TICKETS_TABLE,
        {"ticket_id": ticket_id},
        fields=projections.PUBLIC_TICKET_FIELDS,
    )
    if item is None:
        raise ApiError("TICKET_NOT_FOUND", f"No se encontró un pase con el código {ticket_id}.")
    return 200, projections.public_ticket(item)


lambda_handler = create_handler({("GET", "/tickets/{ticket_id}"): Route(get_ticket, roles=None)})
