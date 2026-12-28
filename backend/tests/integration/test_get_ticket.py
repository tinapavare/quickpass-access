"""GET /tickets/{ticket_id}: consulta pública."""

import json

import pytest
from support import ATTENDEE, ORG, TICKET, WrappedClient, invoke, make_event, put_lock, put_ticket

from shared import dynamo

PUBLIC = {
    "ticket_id",
    "course_id",
    "course_name",
    "session_id",
    "attendee_name",
    "status",
    "created_at",
    "checked_in_at",
}


def get(ticket_id=TICKET):
    event = make_event("GET", "/tickets/{ticket_id}", path={"ticket_id": ticket_id})
    status, data, _ = invoke("qp_get_ticket", event)
    return status, data


@pytest.mark.parametrize(
    "changes",
    [
        {},
        {
            "status": "ingresado",
            "checked_in_at": "2026-12-19T14:04:12.000Z",
            "operator_id": "nails-puerta-01",
            "scan_id": "scan-1",
        },
        {"status": "anulado", "cancelled_by": "org-1", "cancelled_at": "2026-12-19T14:04:12.000Z"},
    ],
)
def test_solo_los_ocho_campos_publicos(aws, changes):
    put_ticket(**changes)
    status, data = get()
    assert (status, set(data)) == (200, PUBLIC)
    assert data["status"] == changes.get("status", "registrado")
    text = json.dumps(data)
    assert ATTENDEE not in text
    assert ORG not in text


def test_dynamodb_nunca_entrega_los_datos_privados(aws, monkeypatch):
    """La política IAM rechaza un GetItem sin esta proyección; moto no lo comprueba."""
    put_ticket()
    requests = []

    def spy(**kwargs):
        requests.append(kwargs)
        return aws.get_item(**kwargs)

    monkeypatch.setattr(dynamo, "client", WrappedClient(aws, get_item=spy))
    assert get()[0] == 200
    (request,) = requests
    assert set(request["ExpressionAttributeNames"].values()) == PUBLIC
    aliases = set(request["ProjectionExpression"].split(", "))
    assert aliases == set(request["ExpressionAttributeNames"])


@pytest.mark.parametrize("ticket_id", ["qp-9f4a-8c12", " QP-9F4A-8C12 "])
def test_normaliza_el_codigo(aws, ticket_id):
    put_ticket()
    assert get(ticket_id)[0] == 200


def test_pase_inexistente(aws):
    status, data = get()
    assert (status, data["error_code"]) == (404, "TICKET_NOT_FOUND")


def test_nunca_expone_un_candado(aws, monkeypatch):
    ticket = put_ticket()
    put_lock(ticket)
    monkeypatch.setattr(dynamo, "client", None)
    for ticket_id in (ticket["lock_pk"], ticket["lock_pk"].replace("#", "%23"), None, "QP-9F4A"):
        assert get(ticket_id)[1]["error_code"] == "INVALID_PAYLOAD"
