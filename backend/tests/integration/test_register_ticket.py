"""POST /tickets contra DynamoDB simulado."""

import json
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from botocore.exceptions import ClientError
from support import (
    ATTENDEE,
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

from shared import dynamo, ids

ORGANIZER = claims(role="organizador", operator_id="org-4f92a1b2")
LOCK = ids.lock_pk(ORG, COURSE, "S01", ATTENDEE)
YEAR = 31_536_000


def register(user=ORGANIZER, **changes):
    body = {
        "course_id": COURSE,
        "session_id": "S01",
        "attendee_id": ATTENDEE,
        "attendee_name": "Laura Martínez",
        "privacy_accepted": True,
        **changes,
    }
    body = {k: v for k, v in body.items() if v is not ...}
    status, data, _ = invoke(
        "qp_register_ticket", make_event("POST", "/tickets", body=body, claims=user)
    )
    return status, data


def index_items(org_id=ORG, course_id=COURSE) -> list[dict]:
    response = dynamo.client.query(
        TableName="quickpass_tickets",
        IndexName="org-course-session-index",
        KeyConditionExpression="org_course_pk = :pk",
        ExpressionAttributeValues=dynamo.to_item({":pk": f"{org_id}#{course_id}"}),
    )
    return [dynamo.from_item(item) for item in response["Items"]]


def scan() -> list[dict]:
    items = dynamo.client.scan(TableName="quickpass_tickets")["Items"]
    return [dynamo.from_item(item) for item in items]


@pytest.fixture
def course(aws):
    put_course()
    return aws


# --- Emisión ------------------------------------------------------------------


def test_crea_el_pase_y_su_candado(course):
    before = int(time.time())
    status, data = register()
    assert (status, data["status"], data["org_id"]) == (201, "registrado", ORG)
    assert data["checked_in_at"] is None

    ticket, lock = get_ticket(data["ticket_id"]), get_ticket(LOCK)
    assert ticket["lock_pk"] == LOCK
    assert ticket["org_course_pk"] == f"{ORG}#{COURSE}"
    assert ticket["privacy_accepted_at"] == ticket["created_at"] == data["created_at"]
    assert before + YEAR <= ticket["expires_at"] <= int(time.time()) + YEAR
    assert lock == {
        "ticket_id": LOCK,
        "ticket_id_ref": data["ticket_id"],
        "expires_at": ticket["expires_at"],
    }


def test_respuesta_sin_atributos_internos(course):
    _, data = register()
    internal = {"lock_pk", "org_course_pk", "expires_at", "privacy_accepted_at", "scan_id"}
    assert not internal & set(data)


def test_el_candado_no_entra_al_indice(course):
    _, data = register()
    assert [item["ticket_id"] for item in index_items()] == [data["ticket_id"]]


def test_normaliza_las_entradas(course):
    status, data = register(
        course_id=COURSE.lower(),
        session_id=" s01 ",
        attendee_id="  Laura.Martinez@Ejemplo.COM ",
        attendee_name="  Laura Martínez ",
    )
    assert status == 201
    assert (data["attendee_id"], data["attendee_name"]) == (ATTENDEE, "Laura Martínez")
    assert register()[1]["error_code"] == "DUPLICATE_ENROLLMENT"


def test_ignora_campos_que_no_controla_el_cliente(course):
    _, data = register(org_id=OTHER_ORG, status="ingresado", ticket_id=TICKET)
    assert (data["org_id"], data["status"]) == (ORG, "registrado")
    assert data["ticket_id"] != TICKET


# --- Validación, RBAC y curso ----------------------------------------------------


@pytest.mark.parametrize(
    "changes",
    [
        {"privacy_accepted": ...},
        {"privacy_accepted": False},
        {"privacy_accepted": "true"},
        {"privacy_accepted": 1},
        {"attendee_id": ...},
        {"attendee_id": "ab"},
        {"attendee_id": " a "},
        {"attendee_id": 1020304050},
        {"attendee_id": "x" * 121},
        {"attendee_id": "İ" * 61},
        {"attendee_name": "A"},
        {"attendee_name": "x" * 121},
        {"attendee_name": "Laura\nMartínez"},
        {"attendee_name": "Laura\ud800"},
        {"course_id": "#PROFILE"},
        {"session_id": None},
    ],
)
def test_payload_invalido_no_toca_dynamodb(no_dynamo, changes):
    status, data = register(**changes)
    assert (status, data["error_code"]) == (400, "INVALID_PAYLOAD")


def test_el_operador_no_puede_registrar(no_dynamo):
    status, data = register(user=claims())
    assert (status, data["error_code"]) == (403, "FORBIDDEN_ROLE")
    assert register(user={})[0] == 401


@pytest.mark.parametrize(
    ("setup", "changes", "expected"),
    [
        ({"org_id": OTHER_ORG}, {}, (404, "COURSE_NOT_FOUND")),
        ({"status": "archivado"}, {}, (409, "COURSE_ARCHIVED")),
        ({"status": "archivado"}, {"session_id": "S99"}, (409, "COURSE_ARCHIVED")),
        ({}, {"session_id": "S99"}, (404, "SESSION_NOT_FOUND")),
    ],
)
def test_reglas_del_curso(aws, setup, changes, expected):
    put_course(**setup)
    status, data = register(**changes)
    assert (status, data["error_code"]) == expected
    assert scan() == []


# --- Duplicados y candados ---------------------------------------------------------


@pytest.mark.parametrize(
    "state",
    [
        {"status": "registrado"},
        {"status": "ingresado", "checked_in_at": "2026-12-19T14:04:12.000Z"},
    ],
)
def test_duplicado_devuelve_el_pase_existente(course, state):
    put_lock(put_ticket(**state))
    status, data = register()
    assert (status, data["error_code"]) == (409, "DUPLICATE_ENROLLMENT")
    assert data["existing_ticket_id"] == TICKET
    assert data["ticket_status"] == state["status"]
    assert data["checked_in_at"] == state.get("checked_in_at")
    assert (data["ticket_course_id"], data["ticket_session_id"]) == (COURSE, "S01")
    assert len(scan()) == 2


def test_la_misma_persona_en_otra_sesion_o_en_otra_organizacion(course):
    put_course(org_id=OTHER_ORG)
    results = [
        register(),
        register(session_id="S02"),
        register(user=claims(org_id=OTHER_ORG, role="organizador")),
    ]
    assert [status for status, _ in results] == [201, 201, 201]
    assert len(index_items()) == 2
    assert len(index_items(OTHER_ORG)) == 1


def test_un_candado_vencido_no_bloquea(course):
    put_lock(put_ticket(), expires_at=int(time.time()))
    status, data = register()
    assert status == 201
    assert get_ticket(LOCK)["ticket_id_ref"] == data["ticket_id"]


def test_un_candado_a_punto_de_vencer_si_bloquea(course):
    put_lock(put_ticket(), expires_at=int(time.time()) + 60)
    assert register()[0] == 409


def test_candado_vigente_cuyo_pase_fue_borrado(course):
    put_lock(put_ticket())
    course.delete_item(TableName="quickpass_tickets", Key=dynamo.to_item({"ticket_id": TICKET}))
    status, data = register()
    assert (status, data["existing_ticket_id"]) == (409, TICKET)
    assert "ticket_status" not in data


def test_diez_registros_simultaneos_emiten_un_solo_pase(course):
    with ThreadPoolExecutor(10) as pool:
        results = list(pool.map(lambda _i: register(), range(10)))
    created = [data for status, data in results if status == 201]
    duplicated = [data for status, data in results if status == 409]
    assert (len(created), len(duplicated)) == (1, 9)
    assert {d["existing_ticket_id"] for d in duplicated} == {created[0]["ticket_id"]}
    assert len(scan()) == 2


# --- Carreras y fallos --------------------------------------------------------------


def test_un_codigo_repetido_genera_otro(course, monkeypatch):
    before = put_ticket(attendee_id="otra@persona.co")
    codes = iter([TICKET, "QP-AAAA-BBBB"])
    monkeypatch.setattr(ids, "new_ticket_id", lambda: next(codes))
    status, data = register()
    assert (status, data["ticket_id"]) == (201, "QP-AAAA-BBBB")
    assert get_ticket() == before
    assert get_ticket(LOCK)["ticket_id_ref"] == "QP-AAAA-BBBB"


def test_agotar_los_codigos_responde_500(course, monkeypatch):
    put_ticket(attendee_id="otra@persona.co")
    monkeypatch.setattr(ids, "new_ticket_id", lambda: TICKET)
    assert register()[0] == 500
    assert len(scan()) == 1


def test_anulacion_simultanea_permite_reinscribir(course, monkeypatch):
    """El candado bloquea, pero el pase se anula antes de que se pueda leer."""
    put_lock(put_ticket())
    calls = []

    def cancelled_in_between(**kwargs):
        calls.append(1)
        try:
            return course.transact_write_items(**kwargs)
        finally:
            if len(calls) == 1:
                put_ticket(status="anulado")
                course.delete_item(
                    TableName="quickpass_tickets", Key=dynamo.to_item({"ticket_id": LOCK})
                )

    monkeypatch.setattr(
        dynamo, "client", WrappedClient(course, transact_write_items=cancelled_in_between)
    )
    assert register()[0] == 201
    assert len(calls) == 2


@pytest.mark.parametrize(("released", "expected"), [(True, 201), (False, 409)])
def test_si_dynamodb_no_devuelve_el_candado_se_consulta(course, monkeypatch, released, expected):
    ticket = put_ticket()
    put_lock(ticket)
    calls = []

    def without_item(**kwargs):
        calls.append(1)
        if len(calls) > 1:
            return course.transact_write_items(**kwargs)
        if released:
            course.delete_item(
                TableName="quickpass_tickets", Key=dynamo.to_item({"ticket_id": LOCK})
            )
        raise ClientError(
            {
                "Error": {"Code": "TransactionCanceledException"},
                "CancellationReasons": [{"Code": "None"}, {"Code": "ConditionalCheckFailed"}],
            },
            "TransactWriteItems",
        )

    monkeypatch.setattr(dynamo, "client", WrappedClient(course, transact_write_items=without_item))
    assert register()[0] == expected


def test_conflicto_de_transaccion_se_reintenta(course, monkeypatch, no_sleep):
    calls = []

    def conflict_once(**kwargs):
        calls.append(1)
        if len(calls) == 1:
            raise ClientError(
                {
                    "Error": {"Code": "TransactionCanceledException"},
                    "CancellationReasons": [{"Code": "None"}, {"Code": "TransactionConflict"}],
                },
                "TransactWriteItems",
            )
        return course.transact_write_items(**kwargs)

    monkeypatch.setattr(dynamo, "client", WrappedClient(course, transact_write_items=conflict_once))
    assert register()[0] == 201


def test_falla_de_dynamodb_responde_500(course, monkeypatch):
    def fail(**_kwargs):
        raise ClientError({"Error": {"Code": "ThrottlingException"}}, "TransactWriteItems")

    monkeypatch.setattr(dynamo, "client", WrappedClient(course, transact_write_items=fail))
    assert register()[1]["error_code"] == "INTERNAL_ERROR"


def test_logs_sin_datos_personales(course, capsys):
    _, data = register()
    register()
    output = capsys.readouterr().out
    for secret in (ATTENDEE, "Laura", "ENR#", LOCK[4:], data["ticket_id"]):
        assert secret not in output
    assert [json.loads(line)["status"] for line in output.splitlines()] == [201, 409]
