"""POST /tickets/{ticket_id}/validate contra DynamoDB simulado."""

import json
from concurrent.futures import ThreadPoolExecutor

import pytest
from botocore.exceptions import ClientError
from support import (
    ATTENDEE,
    COURSE,
    ORG,
    OTHER_ORG,
    TICKET,
    all_keys,
    claims,
    get_ticket,
    invoke,
    make_event,
    put_course,
    put_ticket,
)

from shared import dynamo

CONTEXT_FIELDS = {"ticket_status", "ticket_course_id", "ticket_session_id", "checked_in_at"}


def validate(ticket_id=TICKET, request_id="req-1", user=None, **body):
    payload = {"course_id": COURSE, "session_id": "S01", "scan_id": "scan-1", **body}
    payload = {k: v for k, v in payload.items() if v is not ...}
    event = make_event(
        "POST",
        "/tickets/{ticket_id}/validate",
        path={"ticket_id": ticket_id},
        body=payload,
        claims=claims() if user is None else user,
    )
    status, data, _ = invoke("qp_validate_ticket", event, request_id)
    return status, data


@pytest.fixture
def door(aws):
    put_course()
    put_ticket()
    return aws


# --- Ingreso permitido -------------------------------------------------------


@pytest.mark.parametrize("role", ["operador", "organizador"])
def test_ingreso_permitido_para_ambos_roles(door, role):
    status, data = validate(user=claims(role=role))
    assert (status, data["status"], data["operator_id"]) == (200, "ingresado", "nails-puerta-01")

    stored = get_ticket()
    assert (stored["status"], stored["scan_id"]) == ("ingresado", "scan-1")
    assert stored["checked_in_at"] == data["checked_in_at"]
    assert stored["expires_at"] == 1829138400


def test_respuesta_sin_datos_personales_ni_internos(door):
    _, data = validate()
    hidden = {"attendee_id", "email", "scan_id", "lock_pk", "org_course_pk", "expires_at"}
    assert not hidden & all_keys(data)
    assert ATTENDEE not in json.dumps(data)


def test_normaliza_codigos_en_minusculas(door):
    status, _ = validate("qp-9f4a-8c12", course_id=COURSE.lower(), session_id="s01")
    assert status == 200


def test_usa_el_nombre_del_curso_si_el_pase_no_lo_tiene(aws):
    put_course()
    put_ticket(course_name=None)
    assert validate()[1]["course_name"] == "Taller Intensivo de Manicura Rusa"


# --- 1. Formato y payload: nunca llega a DynamoDB -----------------------------


@pytest.mark.parametrize(
    "ticket_id", ["ENR#" + "a" * 64, "ENR%23abc", "QP-9F4A-8C12\n", "QP-ILOU-0000", "", None]
)
def test_ticket_id_invalido_no_toca_dynamodb(no_dynamo, ticket_id):
    assert validate(ticket_id)[1]["error_code"] == "INVALID_PAYLOAD"


@pytest.mark.parametrize(
    "body",
    [
        {"course_id": ...},
        {"session_id": ...},
        {"course_id": "#PROFILE"},
        {"course_id": "#OPERATOR#op-1"},
        {"session_id": ["S01"]},
        {"scan_id": "x" * 65},
        {"scan_id": None},
    ],
)
def test_payload_invalido_no_toca_dynamodb(no_dynamo, body):
    status, data = validate(**body)
    assert (status, data["error_code"]) == (400, "INVALID_PAYLOAD")


@pytest.mark.parametrize("user", [{}, claims(org_id=None), claims(role="Invitado")])
def test_sin_identidad_valida_responde_401(no_dynamo, user):
    status, data = validate(user=user)
    assert (status, data["error_code"]) == (401, "UNAUTHORIZED")


# --- 2. Curso -----------------------------------------------------------------


def test_curso_inexistente_gana_a_pase_inexistente(aws):
    assert validate()[1]["error_code"] == "COURSE_NOT_FOUND"


def test_curso_archivado_no_modifica_el_pase(aws):
    put_course(status="archivado")
    before = put_ticket()
    status, data = validate()
    assert (status, data["error_code"]) == (409, "COURSE_ARCHIVED")
    assert get_ticket() == before


def test_no_encuentra_el_curso_de_otra_organizacion(aws):
    put_course(org_id=OTHER_ORG)
    assert validate()[0] == 404


# --- 3. Rechazos en orden ------------------------------------------------------


def test_pase_inexistente_no_se_crea(aws):
    put_course()
    status, data = validate()
    assert (status, data["error_code"]) == (404, "TICKET_NOT_FOUND")
    assert get_ticket() is None


@pytest.mark.parametrize("ticket_status", ["registrado", "ingresado", "anulado"])
def test_pase_de_otra_organizacion(aws, ticket_status):
    put_course()
    before = put_ticket(org_id=OTHER_ORG, status=ticket_status, scan_id="scan-1")
    status, data = validate(org_id=OTHER_ORG)  # El org_id del body se ignora.
    assert (status, data["error_code"]) == (403, "FORBIDDEN_ORG")
    assert set(data) == {"error_code", "message"}
    assert get_ticket() == before


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        ({"status": "anulado"}, "TICKET_CANCELLED"),
        ({"status": "anulado", "session_id": "S02"}, "TICKET_CANCELLED"),
        ({"status": "ingresado", "scan_id": "otro", "checked_in_at": "T"}, "ALREADY_USED"),
        ({"status": "ingresado", "session_id": "S02", "scan_id": "otro"}, "ALREADY_USED"),
        ({"status": "ingresado", "session_id": "S02", "scan_id": "scan-1"}, "ALREADY_USED"),
        ({"status": "ingresado", "course_id": "OTRO", "scan_id": "scan-1"}, "ALREADY_USED"),
        ({"status": "ingresado"}, "ALREADY_USED"),
        ({"session_id": "S02"}, "WRONG_SESSION"),
        ({"course_id": "OTRO"}, "WRONG_SESSION"),
    ],
)
def test_prioridad_de_los_rechazos(aws, changes, expected):
    put_course()
    before = put_ticket(**changes)
    status, data = validate()
    assert (status, data["error_code"]) == (409, expected)
    assert CONTEXT_FIELDS <= set(data)
    assert data["ticket_session_id"] == before["session_id"]
    assert data["checked_in_at"] == before.get("checked_in_at")
    assert get_ticket() == before


# --- Idempotencia y concurrencia ------------------------------------------------


def test_reintento_con_el_mismo_scan_id_conserva_la_hora(door):
    first = validate()
    assert validate(request_id="req-2") == first


def test_otro_scan_id_responde_already_used_con_la_hora(door):
    _, first = validate()
    status, data = validate(scan_id="scan-2")
    assert (status, data["checked_in_at"]) == (409, first["checked_in_at"])


@pytest.mark.parametrize("scan_id", [..., "", "  "])
def test_sin_scan_id_cada_invocacion_es_distinta(door, scan_id):
    assert validate(scan_id=scan_id, request_id="req-1")[0] == 200
    assert get_ticket()["scan_id"] == "srv-req-1"
    assert validate(scan_id=scan_id, request_id="req-2")[1]["error_code"] == "ALREADY_USED"


class _Wrapped:
    """Cliente real con `update_item` reemplazado."""

    def __init__(self, real, update_item):
        self._real = real
        self.update_item = update_item

    def __getattr__(self, name):
        return getattr(self._real, name)


@pytest.mark.parametrize("scan_id", ["scan-1", ...])
def test_respuesta_perdida_y_reintento_del_sdk(door, monkeypatch, scan_id):
    """El primer intento se aplica, su respuesta se pierde y el SDK repite la escritura."""

    def applied_twice(**kwargs):
        door.update_item(**kwargs)
        return door.update_item(**kwargs)

    monkeypatch.setattr(dynamo, "client", _Wrapped(door, applied_twice))
    assert validate(scan_id=scan_id)[0] == 200


def test_choque_con_una_anulacion_en_vuelo_se_reintenta(door, monkeypatch, no_sleep):
    calls = []

    def conflict_once(**kwargs):
        calls.append(1)
        if len(calls) == 1:
            raise ClientError({"Error": {"Code": "TransactionConflictException"}}, "UpdateItem")
        return door.update_item(**kwargs)

    monkeypatch.setattr(dynamo, "client", _Wrapped(door, conflict_once))
    assert validate()[0] == 200
    assert len(calls) == 2


def test_falla_de_dynamodb_responde_500(door, monkeypatch):
    def fail(**_kwargs):
        raise ClientError({"Error": {"Code": "ThrottlingException"}}, "UpdateItem")

    monkeypatch.setattr(dynamo, "client", _Wrapped(door, fail))
    status, data = validate()
    assert (status, data["error_code"]) == (500, "INTERNAL_ERROR")


def test_veinte_escaneos_simultaneos_dan_un_solo_ingreso(door):
    with ThreadPoolExecutor(20) as pool:
        results = list(pool.map(lambda i: validate(scan_id=f"scan-{i}"), range(20)))
    winners = [data for status, data in results if status == 200]
    losers = [data for status, data in results if status == 409]
    assert (len(winners), len(losers)) == (1, 19)
    assert {d["error_code"] for d in losers} == {"ALREADY_USED"}
    assert {d["checked_in_at"] for d in losers} == {winners[0]["checked_in_at"]}


# --- Logs ------------------------------------------------------------------------


def test_logs_sin_datos_personales(door, capsys):
    validate()
    validate(scan_id="scan-2")
    lines = capsys.readouterr().out.splitlines()
    assert len(lines) == 2
    for secret in (ATTENDEE, "Laura", TICKET, "puerta@nails.demo", "ENR#"):
        assert secret not in "".join(lines)
    record = json.loads(lines[1])
    assert record["route"] == "POST /tickets/{ticket_id}/validate"
    assert (record["status"], record["error_code"]) == (409, "ALREADY_USED")
    assert (record["org_id"], record["role"]) == (ORG, "operador")
    assert record["latency_ms"] >= 0
