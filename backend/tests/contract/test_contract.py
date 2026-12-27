import pytest
from openapi_schema import assert_matches, spec
from support import COURSE, OTHER_ORG, TICKET, claims, invoke, make_event, put_course, put_ticket

from shared.errors import CONFLICT_CONTEXT, ERROR_STATUS

PATH = "/tickets/{ticket_id}/validate"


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
    event = make_event(
        "POST",
        PATH,
        path={"ticket_id": options.get("ticket_id", TICKET)},
        body={"course_id": COURSE, "session_id": "S01"},
        claims=options.get("claims", claims()),
    )
    actual, body, _ = invoke("qp_validate_ticket", event)
    assert actual == status
    assert_matches(PATH, "post", status, body)


def test_error_500_cumple_su_esquema(aws, monkeypatch):
    monkeypatch.setattr("shared.config.COURSES_TABLE", "tabla_inexistente")
    event = make_event(
        "POST",
        PATH,
        path={"ticket_id": TICKET},
        body={"course_id": COURSE, "session_id": "S01"},
        claims=claims(),
    )
    status, body, _ = invoke("qp_validate_ticket", event)
    assert status == 500
    assert_matches(PATH, "post", 500, body)
