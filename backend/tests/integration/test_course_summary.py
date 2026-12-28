"""GET /courses/{course_id}/summary. summary.json proviene del api.js real (ver tests/golden)."""

import json

import pytest
from support import (
    ATTENDEE,
    BACKEND,
    COURSE,
    ORG,
    OTHER_ORG,
    WrappedClient,
    all_keys,
    claims,
    invoke,
    make_event,
    put_course,
    put_lock,
    put_ticket,
)

from shared import dynamo

ORGANIZER = claims(role="organizador")
GOLDEN = json.loads((BACKEND / "tests/golden/summary.json").read_text(encoding="utf-8"))
SESSIONS = GOLDEN["expected"]["sessions"]


def summary(session_id=None, course_id=COURSE, user=ORGANIZER):
    query = None if session_id is None else {"session_id": session_id}
    event = make_event(
        "GET",
        "/courses/{course_id}/summary",
        path={"course_id": course_id},
        query=query,
        claims=user,
    )
    status, data, _ = invoke("qp_course_summary", event)
    return status, data


@pytest.fixture
def golden(aws):
    """Carga los pases del mock en un orden distinto: la Lambda debe reordenarlos."""
    aws.put_item(TableName="quickpass_courses", Item=dynamo.to_item(GOLDEN["course"]))
    for ticket in sorted(GOLDEN["tickets"], key=lambda t: t["ticket_id"][::-1]):
        item = {**ticket, "org_course_pk": f"{ticket['org_id']}#{ticket['course_id']}"}
        aws.put_item(TableName="quickpass_tickets", Item=dynamo.to_item(item))
    return GOLDEN["course"]["course_id"]


# --- Paridad con frontend/js/api.js ------------------------------------------------------


def test_consolidado_identico_al_frontend(golden):
    status, data = summary(course_id=golden)
    assert status == 200
    assert data.pop("generated_at").endswith("Z")
    assert data == GOLDEN["expected"]["consolidated"]


@pytest.mark.parametrize("session_id", SESSIONS)
def test_sesion_identica_al_frontend(golden, session_id):
    _, data = summary(session_id, golden)
    del data["generated_at"]
    tickets = {t["ticket_id"]: t for t in GOLDEN["tickets"]}
    assert data["tickets"] == [tickets[t["ticket_id"]] for t in data["tickets"]]
    data["tickets"] = [t["ticket_id"] for t in data["tickets"]]
    assert data == SESSIONS[session_id]


# --- RBAC y privacidad ----------------------------------------------------------------------


def test_el_operador_ve_el_aforo_sin_datos_personales(golden, monkeypatch):
    queries = []
    real = dynamo.client

    def spy(**kwargs):
        response = real.query(**kwargs)
        queries.append(response["Items"])
        return response

    monkeypatch.setattr(dynamo, "client", WrappedClient(real, query=spy))
    status, data = summary("S01", golden, claims())
    assert (status, data["tickets"]) == (200, [])
    assert data["summary"] == SESSIONS["S01"]["summary"]
    assert not {"attendee_id", "attendee_name", "by_attendee"} & all_keys(data)
    # Los datos personales ni siquiera salen de DynamoDB.
    assert {key for items in queries for item in items for key in item} == {"status"}


@pytest.mark.parametrize("session_id", [None, "", "  "])
@pytest.mark.parametrize("course_id", [COURSE, "NO-EXISTE", "#PROFILE"])
def test_el_operador_no_ve_el_consolidado(no_dynamo, session_id, course_id):
    status, data = summary(session_id, course_id, claims())
    assert (status, data["error_code"]) == (403, "FORBIDDEN_ROLE")


def test_sin_identidad(no_dynamo):
    assert summary(user={})[0] == 401


# --- Validación y aislamiento ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("session_id", "course_id"),
    [(None, "#PROFILE"), (None, "%23PROFILE"), ("S 1", COURSE), ("x" * 33, COURSE), (None, None)],
)
def test_datos_invalidos_no_tocan_dynamodb(no_dynamo, session_id, course_id):
    assert summary(session_id, course_id)[1]["error_code"] == "INVALID_PAYLOAD"


def test_curso_de_otra_organizacion(aws):
    put_course(org_id=OTHER_ORG)
    put_ticket(org_id=OTHER_ORG)
    status, data = summary()
    assert (status, data["error_code"]) == (404, "COURSE_NOT_FOUND")


def test_mismo_codigo_en_dos_organizaciones(aws):
    put_course()
    put_course(org_id=OTHER_ORG)
    put_ticket("QP-0000-0001")
    put_ticket("QP-0000-0002", org_id=OTHER_ORG, attendee_id="otra@persona.co")
    _, data = summary()
    assert data["org_id"] == ORG
    assert [a["attendee_id"] for a in data["by_attendee"]] == [ATTENDEE]


def test_un_evento_archivado_conserva_su_informe(aws):
    put_course(status="archivado")
    put_ticket()
    assert summary()[1]["global_summary"]["total_active_enrollments"] == 1


def test_normaliza_curso_y_sesion(aws):
    put_course()
    put_ticket()
    _, data = summary(" s01 ", COURSE.lower())
    assert (data["session_id"], data["summary"]["registered"]) == ("S01", 1)


def test_evento_sin_pases(aws):
    put_course()
    _, data = summary()
    assert data["by_attendee"] == []
    assert data["global_summary"]["attendance_rate_pct"] == 0
    assert [s["total_active"] for s in data["by_session"]] == [0, 0]


def test_los_candados_no_cuentan(aws):
    put_course()
    put_lock(put_ticket())
    assert summary()[1]["global_summary"]["total_active_enrollments"] == 1


# --- Paginación ---


def test_pagina_hasta_agotar_los_resultados(golden, monkeypatch):
    real, pages = dynamo.client, []

    def small_pages(**kwargs):
        pages.append(kwargs.get("ExclusiveStartKey"))
        return real.query(**kwargs, Limit=50)

    monkeypatch.setattr(dynamo, "client", WrappedClient(real, query=small_pages))
    _, data = summary(course_id=golden)
    assert len(pages) == 6
    assert data["global_summary"] == GOLDEN["expected"]["consolidated"]["global_summary"]


def test_mas_de_un_megabyte_no_se_trunca(aws, monkeypatch):
    put_course()
    for i in range(12):
        put_ticket(f"QP-0000-{i:04}", attendee_id=f"p{i}@x.co", attendee_name="x" * 100_000)
    pages = []

    def spy(**kwargs):
        pages.append(1)
        return aws.query(**kwargs)

    monkeypatch.setattr(dynamo, "client", WrappedClient(aws, query=spy))
    assert summary("S01")[1]["summary"]["registered"] == 12
    assert len(pages) > 1


def test_logs_sin_datos_personales(aws, capsys):
    put_course()
    put_ticket()
    summary()
    output = capsys.readouterr().out
    assert ATTENDEE not in output
    assert "Laura" not in output
