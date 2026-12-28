"""Catálogo de eventos contra DynamoDB simulado."""

from concurrent.futures import ThreadPoolExecutor

import pytest
from botocore.exceptions import ClientError
from support import (
    COURSE,
    ORG,
    OTHER_ORG,
    WrappedClient,
    claims,
    invoke,
    make_event,
    put_course,
)

from shared import config, dynamo

ORGANIZER = claims(role="organizador", operator_id="org-4f92a1b2")
RESERVED = ["#PROFILE", "%23PROFILE", "#OPERATOR#op-1", "%23OPERATOR%23op-1", "A", None]


def call(method, resource, *, course_id=None, body=None, user=ORGANIZER):
    path = {"course_id": course_id} if "{course_id}" in resource else None
    event = make_event(method, resource, path=path, body=body, claims=user)
    status, data, _ = invoke("qp_courses", event)
    return status, data


def list_courses(user=ORGANIZER):
    return call("GET", "/courses", user=user)


def create(user=ORGANIZER, **changes):
    body = {"course_id": COURSE, "course_name": "Taller Nail Art", **changes}
    return call("POST", "/courses", body={k: v for k, v in body.items() if v is not ...}, user=user)


def update(body, course_id=COURSE, user=ORGANIZER):
    return call("PATCH", "/courses/{course_id}", course_id=course_id, body=body, user=user)


def add_session(session_id, course_id=COURSE, user=ORGANIZER):
    return call(
        "POST",
        "/courses/{course_id}/sessions",
        course_id=course_id,
        body={"session_id": session_id},
        user=user,
    )


def stored(course_id=COURSE, org_id=ORG):
    return dynamo.get_item("quickpass_courses", {"org_id": org_id, "course_id": course_id})


def put_internal(aws, org_id=ORG):
    """Perfil y operador, que comparten tabla con los eventos."""
    for key in ("#PROFILE", "#OPERATOR#op-7c1e09ab"):
        item = {
            "org_id": org_id,
            "course_id": key,
            "email": "admin@nails.demo",
            "status": "activo",
            "sessions": [],
        }
        aws.put_item(TableName="quickpass_courses", Item=dynamo.to_item(item))


# --- GET /courses -----------------------------------------------------------------


@pytest.mark.parametrize("role", ["organizador", "operador"])
def test_lista_solo_los_eventos_propios(aws, role):
    put_internal(aws)
    put_course()
    put_course(org_id=OTHER_ORG, course_id="CHARLA-AWS-01")
    status, data = list_courses(claims(role=role))
    assert (status, data["org_id"]) == (200, ORG)
    assert [c["course_id"] for c in data["courses"]] == [COURSE]
    assert "admin@nails.demo" not in str(data)


def test_todo_codigo_valido_aparece_en_la_lista(aws):
    """La condición de clave excluye "#…" sin perder códigos que empiecen por - _ o un número."""
    put_internal(aws)
    for course_id in ("--", "-A", "00", "__", "ZZ"):
        put_course(course_id=course_id)
    assert {c["course_id"] for c in list_courses()[1]["courses"]} == {"--", "-A", "00", "__", "ZZ"}


def test_ordena_del_mas_nuevo_al_mas_antiguo_y_pagina(aws, monkeypatch):
    for i in range(25):
        put_course(course_id=f"C-{i:02}", created_at=f"2026-12-{(i * 7) % 25 + 1:02}T12:00:00.000Z")
    pages = []

    def small_pages(**kwargs):
        pages.append(1)
        return aws.query(**kwargs, Limit=10)

    monkeypatch.setattr(dynamo, "client", WrappedClient(aws, query=small_pages))
    dates = [c["created_at"] for c in list_courses()[1]["courses"]]
    assert (len(dates), len(pages)) == (25, 3)
    assert dates == sorted(dates, reverse=True)


def test_organizacion_sin_eventos(aws):
    assert list_courses() == (200, {"org_id": ORG, "courses": []})


# --- POST /courses ----------------------------------------------------------------


def test_crea_un_evento_activo(aws):
    status, data = create(course_id=" taller-01 ", sessions=["s01", "S02", "S01"])
    assert status == 201
    assert (data["org_id"], data["course_id"], data["status"]) == (ORG, "TALLER-01", "activo")
    assert (data["sessions"], data["updated_at"]) == (["S01", "S02"], None)
    assert list_courses()[1]["courses"] == [data]


def test_sesion_por_defecto_y_campos_ajenos_ignorados(aws):
    _, data = create(org_id=OTHER_ORG, status="archivado")
    assert (data["sessions"], data["org_id"], data["status"]) == (["S01"], ORG, "activo")


def test_el_codigo_no_se_repite_en_la_organizacion(aws):
    put_course()
    before = stored()
    status, data = create(course_id=COURSE.lower())
    assert (status, data["error_code"]) == (409, "COURSE_ALREADY_EXISTS")
    assert stored() == before


def test_otra_organizacion_puede_usar_el_mismo_codigo(aws):
    put_course(org_id=OTHER_ORG)
    assert create()[0] == 201


@pytest.mark.parametrize(
    "changes",
    [
        {"course_id": ...},
        {"course_id": "#PROFILE"},
        {"course_id": "CURSO 1"},
        {"course_name": ...},
        {"course_name": "AB"},
        {"course_name": "Taller\tNail"},
        {"sessions": []},
        {"sessions": None},
        {"sessions": "S01"},
        {"sessions": ["S 1"]},
        {"sessions": [f"S{i}" for i in range(31)]},
    ],
)
def test_crear_con_datos_invalidos_no_toca_dynamodb(no_dynamo, changes):
    status, data = create(**changes)
    assert (status, data["error_code"]) == (400, "INVALID_PAYLOAD")


# --- PATCH /courses/{course_id} -------------------------------------------------------


def test_renombra_y_archiva_por_separado(aws):
    put_course()
    before = stored()
    status, renamed = update({"course_name": "  Nuevo nombre "}, course_id=COURSE.lower())
    assert (status, renamed["course_name"], renamed["status"]) == (200, "Nuevo nombre", "activo")
    assert renamed["updated_at"] is not None

    _, archived = update({"status": "archivado"})
    assert (archived["course_name"], archived["status"]) == ("Nuevo nombre", "archivado")
    assert {k: stored()[k] for k in ("sessions", "created_at")} == {
        k: before[k] for k in ("sessions", "created_at")
    }
    assert update({"status": "activo"})[1]["status"] == "activo"


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"sessions": ["S09"]},
        {"course_name": None},
        {"course_name": "AB"},
        {"status": "borrado"},
        {"status": None},
        {"status": ["activo"]},
        {"course_name": "Nombre válido", "status": "otro"},
        [],
    ],
)
def test_actualizar_con_datos_invalidos_no_toca_dynamodb(no_dynamo, body):
    assert update(body)[1]["error_code"] == "INVALID_PAYLOAD"


def test_actualizar_no_crea_eventos(aws):
    put_course(org_id=OTHER_ORG)
    before = stored(org_id=OTHER_ORG)
    status, data = update({"status": "archivado"})
    assert (status, data["error_code"]) == (404, "COURSE_NOT_FOUND")
    assert stored() is None
    assert stored(org_id=OTHER_ORG) == before


@pytest.mark.parametrize("course_id", RESERVED)
def test_perfil_y_operadores_no_se_editan_como_eventos(no_dynamo, course_id):
    assert update({"status": "archivado"}, course_id)[1]["error_code"] == "INVALID_PAYLOAD"
    assert add_session("S09", course_id)[1]["error_code"] == "INVALID_PAYLOAD"


# --- POST /courses/{course_id}/sessions ----------------------------------------------------


def test_agrega_la_sesion_al_final(aws):
    put_course()
    status, data = add_session("s03", COURSE.lower())
    assert (status, data["sessions"]) == (200, ["S01", "S02", "S03"])
    assert data["updated_at"] == stored()["updated_at"]


@pytest.mark.parametrize(
    ("course", "session_id", "expected"),
    [
        (None, "S03", (404, "COURSE_NOT_FOUND")),
        ({"status": "archivado"}, "S01", (409, "COURSE_ARCHIVED")),
        ({}, "s01", (409, "SESSION_ALREADY_EXISTS")),
        ({"sessions": [f"S{i}" for i in range(30)]}, "S29", (409, "SESSION_ALREADY_EXISTS")),
        ({"sessions": [f"S{i}" for i in range(30)]}, "S30", (400, "INVALID_PAYLOAD")),
    ],
)
def test_orden_de_los_rechazos_de_sesion(aws, course, session_id, expected):
    if course is not None:
        put_course(**course)
    before = stored()
    status, data = add_session(session_id)
    assert (status, data["error_code"]) == expected
    assert stored() == before


@pytest.mark.parametrize("session_id", ["S01", "S02"])
def test_otra_edicion_en_el_mismo_milisegundo_no_oculta_el_duplicado(aws, monkeypatch, session_id):
    """Un `updated_at` igual no basta para tomar la escritura como propia."""
    moment = config.utc_now()
    monkeypatch.setattr(config, "utc_now", lambda: moment)
    put_course()
    assert add_session("S03")[0] == 200
    assert update({"course_name": "Nombre editado"})[0] == 200
    assert add_session(session_id)[1]["error_code"] == "SESSION_ALREADY_EXISTS"


@pytest.mark.parametrize("session_id", [None, "", "S 1", "x" * 33])
def test_sesion_invalida_no_toca_dynamodb(no_dynamo, session_id):
    assert add_session(session_id)[0] == 400


def test_altas_simultaneas_respetan_el_limite(aws):
    put_course(sessions=[f"S{i}" for i in range(27)])
    with ThreadPoolExecutor(10) as pool:
        results = list(pool.map(lambda i: add_session(f"N{i}")[0], range(10)))
    assert (results.count(200), results.count(400)) == (3, 7)
    assert len(stored()["sessions"]) == 30


def test_la_misma_sesion_a_la_vez_se_agrega_una_vez(aws, monkeypatch):
    put_course()
    with ThreadPoolExecutor(10) as pool:
        results = list(pool.map(lambda _i: add_session("S03")[0], range(10)))
    assert set(results) <= {200, 409}
    assert stored()["sessions"] == ["S01", "S02", "S03"]


# --- RBAC y fallos -------------------------------------------------------------------------


@pytest.mark.parametrize(
    "operation",
    [
        create,
        lambda user: update({"status": "archivado"}, user=user),
        lambda user: add_session("S03", user=user),
    ],
)
def test_el_operador_solo_puede_listar(no_dynamo, operation):
    status, data = operation(user=claims())
    assert (status, data["error_code"]) == (403, "FORBIDDEN_ROLE")
    assert operation(user={})[0] == 401


@pytest.mark.parametrize(
    ("name", "operation", "expected"),
    [
        ("put_item", create, 201),
        ("update_item", lambda: update({"status": "archivado"}), 200),
        ("update_item", lambda: add_session("S03"), 200),
    ],
)
def test_respuesta_perdida_y_reintento_del_sdk(aws, monkeypatch, name, operation, expected):
    if name == "update_item":
        put_course()
    real = getattr(aws, name)

    def applied_twice(**kwargs):
        real(**kwargs)
        return real(**kwargs)

    monkeypatch.setattr(dynamo, "client", WrappedClient(aws, **{name: applied_twice}))
    assert operation()[0] == expected


@pytest.mark.parametrize(
    "operation", [create, lambda: update({"status": "activo"}), lambda: add_session("S9")]
)
def test_falla_de_dynamodb_responde_500(aws, monkeypatch, operation):
    def fail(**_kwargs):
        raise ClientError({"Error": {"Code": "ThrottlingException"}}, "Operacion")

    monkeypatch.setattr(dynamo, "client", WrappedClient(aws, put_item=fail, update_item=fail))
    assert operation()[1]["error_code"] == "INTERNAL_ERROR"
