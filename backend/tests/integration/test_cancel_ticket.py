"""PATCH /tickets/{ticket_id}/cancel contra DynamoDB simulado."""

import json
from concurrent.futures import ThreadPoolExecutor

import pytest
from botocore.exceptions import ClientError
from support import (
    COURSE,
    ORG,
    OTHER_ORG,
    TICKET,
    WrappedClient,
    claims,
    get_ticket,
    invoke,
    make_event,
    put_course,
    put_lock,
    put_ticket,
)

from shared import dynamo

ORGANIZER = claims(role="organizador", operator_id="org-4f92a1b2")
TABLE = "quickpass_tickets"


def cancel(ticket_id=TICKET, user=ORGANIZER):
    event = make_event(
        "PATCH", "/tickets/{ticket_id}/cancel", path={"ticket_id": ticket_id}, claims=user
    )
    status, data, _ = invoke("qp_cancel_ticket", event)
    return status, data


def register():
    body = {
        "course_id": COURSE,
        "session_id": "S01",
        "attendee_id": "laura.martinez@ejemplo.com",
        "attendee_name": "Laura Martínez",
        "privacy_accepted": True,
    }
    return invoke("qp_register_ticket", make_event("POST", "/tickets", body=body, claims=ORGANIZER))


def validate(scan_id):
    event = make_event(
        "POST",
        "/tickets/{ticket_id}/validate",
        path={"ticket_id": TICKET},
        body={"course_id": COURSE, "session_id": "S01", "scan_id": scan_id},
        claims=claims(),
    )
    return invoke("qp_validate_ticket", event)


@pytest.fixture
def enrolled(aws):
    put_course()
    ticket = put_ticket()
    put_lock(ticket)
    return ticket


# --- Anulación ----------------------------------------------------------------------


def test_anula_y_libera_el_candado(enrolled):
    status, data = cancel()
    assert (status, data["status"], data["cancelled_by"]) == (200, "anulado", "org-4f92a1b2")
    assert data["operator_id"] is None
    assert not {"lock_pk", "expires_at", "org_course_pk"} & set(data)

    stored = get_ticket()
    assert {k: stored[k] for k in ("status", "cancelled_at", "cancelled_by")} == {
        k: data[k] for k in ("status", "cancelled_at", "cancelled_by")
    }
    assert get_ticket(enrolled["lock_pk"]) is None


def test_ciclo_completo_registrar_anular_y_reinscribir(aws):
    put_course()
    _, first, _ = register()
    assert cancel(first["ticket_id"])[0] == 200
    status, second, _ = register()
    assert status == 201
    assert second["ticket_id"] != first["ticket_id"]
    assert get_ticket(first["ticket_id"])["status"] == "anulado"
    assert register()[1]["existing_ticket_id"] == second["ticket_id"]


def test_anula_aunque_el_candado_ya_no_exista(aws):
    put_ticket()
    assert cancel()[0] == 200


def test_no_borra_el_candado_de_una_reinscripcion(enrolled):
    put_lock(enrolled, ticket_id_ref="QP-AAAA-BBBB")
    status, _ = cancel()
    assert (status, get_ticket()["status"]) == (200, "anulado")
    assert get_ticket(enrolled["lock_pk"])["ticket_id_ref"] == "QP-AAAA-BBBB"


# --- Rechazos -------------------------------------------------------------------------


@pytest.mark.parametrize("user", [claims(), claims(role="Invitado"), {}])
def test_solo_el_organizador(no_dynamo, user):
    assert cancel(user=user)[0] == (403 if user.get("cognito:groups") == "Operador" else 401)


@pytest.mark.parametrize("ticket_id", ["ENR#" + "a" * 64, "ENR%23a", "QP-9F4A-8C12\n", None])
def test_codigo_invalido_no_toca_dynamodb(no_dynamo, ticket_id):
    assert cancel(ticket_id)[1]["error_code"] == "INVALID_PAYLOAD"


def test_pase_inexistente(aws):
    assert cancel()[1]["error_code"] == "TICKET_NOT_FOUND"


@pytest.mark.parametrize("ticket_status", ["registrado", "ingresado", "anulado"])
def test_pase_de_otra_organizacion(aws, ticket_status):
    before = put_ticket(org_id=OTHER_ORG, status=ticket_status)
    status, data = cancel()
    assert (status, data["error_code"]) == (403, "FORBIDDEN_ORG")
    assert set(data) == {"error_code", "message"}
    assert get_ticket() == before


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        ({"status": "ingresado", "checked_in_at": "2026-12-19T14:04:12.000Z"}, "ALREADY_USED"),
        ({"status": "anulado"}, "ALREADY_CANCELLED"),
    ],
)
def test_estados_terminales(aws, changes, expected):
    before = put_ticket(**changes)
    status, data = cancel()
    assert (status, data["error_code"]) == (409, expected)
    assert data["ticket_status"] == changes["status"]
    assert data["checked_in_at"] == changes.get("checked_in_at")
    assert get_ticket() == before


# --- Carreras y fallos -------------------------------------------------------------------


@pytest.mark.parametrize("lock_reused", [False, True])
@pytest.mark.parametrize(
    ("change", "expected"),
    [
        ({"status": "ingresado", "checked_in_at": "2026-12-19T14:04:12.000Z"}, "ALREADY_USED"),
        ({"status": "anulado"}, "ALREADY_CANCELLED"),
        (None, "TICKET_NOT_FOUND"),
    ],
)
def test_otra_operacion_se_adelanta(aws, enrolled, monkeypatch, change, expected, lock_reused):
    """El pase cambia entre la lectura y la escritura, por las dos vías de anulación."""

    def overtaken(real):
        def operation(**kwargs):
            if change is None:
                aws.delete_item(TableName=TABLE, Key=dynamo.to_item({"ticket_id": TICKET}))
            else:
                put_ticket(**change)
            return real(**kwargs)

        return operation

    if lock_reused:
        put_lock(enrolled, ticket_id_ref="QP-AAAA-BBBB")
        client = WrappedClient(aws, update_item=overtaken(aws.update_item))
    else:
        client = WrappedClient(aws, transact_write_items=overtaken(aws.transact_write_items))
    monkeypatch.setattr(dynamo, "client", client)
    assert cancel()[1]["error_code"] == expected


def test_reintento_del_sdk_reconoce_su_propia_escritura(aws, enrolled, monkeypatch):
    put_lock(enrolled, ticket_id_ref="QP-AAAA-BBBB")

    def applied_twice(**kwargs):
        aws.update_item(**kwargs)
        return aws.update_item(**kwargs)

    monkeypatch.setattr(dynamo, "client", WrappedClient(aws, update_item=applied_twice))
    assert cancel()[0] == 200


def test_ingresar_y_anular_a_la_vez_deja_un_solo_estado(enrolled):
    actions = [lambda: cancel()[0], lambda: validate("scan-1")[0]] * 5
    with ThreadPoolExecutor(10) as pool:
        results = list(pool.map(lambda action: action(), actions))
    cancelled = results[0::2].count(200)
    checked_in = results[1::2].count(200)
    # Los 5 ingresos comparten scan_id: si uno gana, los demás son reintentos válidos.
    assert (cancelled, checked_in) in {(1, 0), (0, 5)}
    assert get_ticket()["status"] == ("anulado" if cancelled else "ingresado")


def test_conflicto_de_transaccion_se_reintenta(aws, enrolled, monkeypatch, no_sleep):
    calls = []

    def conflict_once(**kwargs):
        calls.append(1)
        if len(calls) == 1:
            raise ClientError(
                {
                    "Error": {"Code": "TransactionCanceledException"},
                    "CancellationReasons": [{"Code": "TransactionConflict"}, {"Code": "None"}],
                },
                "TransactWriteItems",
            )
        return aws.transact_write_items(**kwargs)

    monkeypatch.setattr(dynamo, "client", WrappedClient(aws, transact_write_items=conflict_once))
    assert cancel()[0] == 200
    assert len(calls) == 2


def test_logs_sin_datos_personales(enrolled, capsys):
    cancel()
    cancel()
    output = capsys.readouterr().out
    for secret in (enrolled["attendee_id"], "Laura", TICKET, "ENR#", enrolled["lock_pk"][4:]):
        assert secret not in output
    assert [json.loads(line)["status"] for line in output.splitlines()] == [200, 409]


@pytest.mark.parametrize("operation", ["transact_write_items", "update_item"])
def test_falla_de_dynamodb_responde_500(aws, enrolled, monkeypatch, operation):
    put_lock(enrolled, ticket_id_ref="QP-AAAA-BBBB")

    def fail(**_kwargs):
        raise ClientError({"Error": {"Code": "ThrottlingException"}}, "Operacion")

    monkeypatch.setattr(dynamo, "client", WrappedClient(aws, **{operation: fail}))
    assert cancel()[1]["error_code"] == "INTERNAL_ERROR"


def test_rechazo_sin_causa_conocida_responde_500(aws, enrolled, monkeypatch):
    def rejected(**_kwargs):
        raise ClientError(
            {
                "Error": {"Code": "TransactionCanceledException"},
                "CancellationReasons": [
                    {"Code": "ConditionalCheckFailed", "Item": dynamo.to_item(enrolled)},
                    {"Code": "None"},
                ],
            },
            "TransactWriteItems",
        )

    monkeypatch.setattr(dynamo, "client", WrappedClient(aws, transact_write_items=rejected))
    assert cancel()[0] == 500
    assert get_ticket()["org_id"] == ORG
