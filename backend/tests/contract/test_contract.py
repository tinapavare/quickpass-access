import pytest
from openapi_schema import FORMATS, assert_matches, spec
from support import (
    ATTENDEE,
    COURSE,
    OTHER_ORG,
    TICKET,
    claims,
    invoke,
    make_event,
    put_course,
    put_lock,
    put_ticket,
)

from shared.errors import CONFLICT_CONTEXT, ERROR_STATUS

PATH = "/tickets/{ticket_id}/validate"


def validate_event(ticket_id=TICKET, user=None) -> dict:
    return make_event(
        "POST",
        PATH,
        path={"ticket_id": ticket_id},
        body={"course_id": COURSE, "session_id": "S01"},
        claims=claims() if user is None else user,
    )


def test_version_del_contrato():
    assert spec()["info"]["version"] == "2.3.1"
    operations = [m for p in spec()["paths"].values() for m in p if m in {"get", "post", "patch"}]
    assert (len(spec()["paths"]), len(operations)) == (11, 14)


def test_catalogo_de_errores_identico_al_contrato():
    schemas = spec()["components"]["schemas"]
    assert set(ERROR_STATUS) == set(schemas["ErrorCode"]["enum"])
    conflict = schemas["ConflictErrorResponse"]["properties"]
    assert set(conflict) - {"error_code", "message"} == CONFLICT_CONTEXT
    conflicts = {code for code, status in ERROR_STATUS.items() if status == 409}
    assert conflicts == set(conflict["error_code"]["enum"])


def test_ningun_enum_es_nullable_sin_listar_null():
    """En OpenAPI 3.0, `nullable` no agrega null a un `enum`: esa combinación se contradice."""

    def nodes(value):
        if isinstance(value, dict):
            yield value
            value = list(value.values())
        if isinstance(value, list):
            for child in value:
                yield from nodes(child)

    assert not [n for n in nodes(spec()) if n.get("nullable") and None not in n.get("enum", [None])]


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("created_at", "NOT-A-DATE"),
        ("checked_in_at", "2026-13-40T99:00:00.000Z"),
        ("checked_in_at", "2026-12-19T14:04:12.000-05:00"),
        ("created_at", "2026-12-19T14:04:12Z"),
    ],
)
def test_el_validador_detecta_fechas_invalidas(aws, field, value):
    put_course()
    put_ticket()
    _, body, _ = invoke("qp_validate_ticket", validate_event())
    assert_matches(PATH, "post", 200, body)
    with pytest.raises(AssertionError):
        assert_matches(PATH, "post", 200, {**body, field: value})


@pytest.mark.parametrize(
    ("value", "valid"), [("a@b.co", True), ("a@b", False), ("a b@c.co", False)]
)
def test_el_validador_revisa_correos(value, valid):
    assert FORMATS.conforms(value, "email") is valid


def test_perfil_declara_404_en_ambos_metodos():
    profile = spec()["paths"]["/orgs/profile"]
    assert all("404" in profile[m]["responses"] for m in ("get", "patch"))


@pytest.mark.parametrize(
    ("status", "course", "ticket", "options"),
    [
        (200, {}, {}, {}),
        (400, None, None, {"ticket_id": "ENR#x"}),
        (401, None, None, {"claims": {}}),
        (403, {}, {"org_id": OTHER_ORG}, {}),
        (404, {}, None, {}),
        (404, None, None, {}),
        (409, {"status": "archivado"}, None, {}),
        (409, {}, {"status": "anulado"}, {}),
        (409, {}, {"status": "ingresado", "checked_in_at": "2026-12-19T14:04:12.000Z"}, {}),
        (409, {}, {"session_id": "S02"}, {}),
    ],
)
def test_validate_cumple_su_esquema(aws, status, course, ticket, options):
    if course is not None:
        put_course(**course)
    if ticket is not None:
        put_ticket(**ticket)
    event = validate_event(options.get("ticket_id", TICKET), options.get("claims"))
    actual, body, _ = invoke("qp_validate_ticket", event)
    assert actual == status
    assert_matches(PATH, "post", status, body)


def test_error_500_cumple_su_esquema(aws, monkeypatch):
    monkeypatch.setattr("shared.config.COURSES_TABLE", "tabla_inexistente")
    status, body, _ = invoke("qp_validate_ticket", validate_event())
    assert status == 500
    assert_matches(PATH, "post", 500, body)


ORGANIZER = claims(role="organizador")
CHECKED_IN = {"status": "ingresado", "checked_in_at": "2026-12-19T14:04:12.000Z"}


@pytest.mark.parametrize(
    ("status", "course", "ticket", "changes", "user"),
    [
        (201, {}, None, {}, ORGANIZER),
        (400, None, None, {"privacy_accepted": False}, ORGANIZER),
        (401, None, None, {}, {}),
        (403, None, None, {}, claims()),
        (404, None, None, {}, ORGANIZER),
        (404, {}, None, {"session_id": "S99"}, ORGANIZER),
        (409, {"status": "archivado"}, None, {}, ORGANIZER),
        (409, {}, {}, {}, ORGANIZER),
        (409, {}, CHECKED_IN, {}, ORGANIZER),
    ],
)
def test_register_cumple_su_esquema(aws, status, course, ticket, changes, user):
    if course is not None:
        put_course(**course)
    if ticket is not None:
        put_lock(put_ticket(**ticket))
    body = {
        "course_id": COURSE,
        "session_id": "S01",
        "attendee_id": ATTENDEE,
        "attendee_name": "Laura Martínez",
        "privacy_accepted": True,
        **changes,
    }
    event = make_event("POST", "/tickets", body=body, claims=user)
    actual, data, _ = invoke("qp_register_ticket", event)
    assert actual == status
    assert_matches("/tickets", "post", status, data)


@pytest.mark.parametrize(
    ("status", "ticket", "ticket_id"),
    [(200, {}, TICKET), (200, CHECKED_IN, TICKET), (400, None, "ENR#x"), (404, None, TICKET)],
)
def test_get_cumple_su_esquema(aws, status, ticket, ticket_id):
    if ticket is not None:
        put_ticket(**ticket)
    path = "/tickets/{ticket_id}"
    actual, data, _ = invoke(
        "qp_get_ticket", make_event("GET", path, path={"ticket_id": ticket_id})
    )
    assert actual == status
    assert_matches(path, "get", status, data)


@pytest.mark.parametrize(
    ("status", "ticket", "ticket_id", "user"),
    [
        (200, {}, TICKET, ORGANIZER),
        (400, None, "ENR#x", ORGANIZER),
        (401, None, TICKET, {}),
        (403, None, TICKET, claims()),
        (403, {"org_id": OTHER_ORG}, TICKET, ORGANIZER),
        (404, None, TICKET, ORGANIZER),
        (409, CHECKED_IN, TICKET, ORGANIZER),
        (409, {"status": "anulado"}, TICKET, ORGANIZER),
    ],
)
def test_cancel_cumple_su_esquema(aws, status, ticket, ticket_id, user):
    if ticket is not None:
        put_ticket(**ticket)
    path = "/tickets/{ticket_id}/cancel"
    event = make_event("PATCH", path, path={"ticket_id": ticket_id}, claims=user)
    actual, data, _ = invoke("qp_cancel_ticket", event)
    assert actual == status
    assert_matches(path, "patch", status, data)
