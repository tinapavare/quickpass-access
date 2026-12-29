"""Recorrido completo de dos organizaciones con los mismos códigos, sin datos precargados.

Las cuentas se crean por la API y los tokens salen de un inicio de sesión en Cognito simulado.
Cada respuesta se compara con el contrato.
"""

import json
from types import SimpleNamespace

import pytest
from openapi_schema import assert_matches, operations
from support import all_keys, all_routes, invoke, login, make_event

from shared import dynamo

COURSE = "TALLER-01"
PERSON = {"attendee_id": "1020304050", "attendee_name": "Laura Martínez"}
PASSWORD = "Segura2026"
INTERNAL = {"lock_pk", "scan_id", "org_course_pk", "expires_at", "privacy_accepted_at"}


def as_gateway(token: dict) -> dict:
    """API Gateway entrega cada claim como texto, y los grupos separados por comas."""
    return {k: ",".join(v) if isinstance(v, list) else str(v) for k, v in token.items()}


class Api:
    """Cliente que recorre la API como el frontend y guarda cada respuesta."""

    def __init__(self):
        self.history = []

    def __call__(self, method, path, body=None, user=None, query=None, expect=None):
        resource, params = self._match(method, path)
        event = make_event(
            method, resource, path=params, body=body, query=query, claims=user and user.claims
        )
        status, data, _ = invoke(all_routes()[method, resource][0], event)
        assert_matches(resource, method, status, data)
        self.history.append((user.role if user else "público", method, resource, status, data))
        if expect is not None:
            assert status == expect, data
        return data

    @staticmethod
    def _match(method, path):
        parts = path.strip("/").split("/")
        for verb, resource in operations():
            names = resource.strip("/").split("/")
            if verb != method or len(names) != len(parts):
                continue
            if all(n == p or n.startswith("{") for n, p in zip(names, parts, strict=True)):
                pairs = zip(names, parts, strict=True)
                return resource, {n[1:-1]: p for n, p in pairs if n.startswith("{")} or None
        raise AssertionError(f"Ruta fuera del contrato: {method} {path}")


def rows(org_id: str) -> list[dict]:
    """Todo lo que guarda DynamoDB de una organización, incluidos sus candados."""
    tables = ("quickpass_courses", "quickpass_tickets")
    items = [dynamo.from_item(i) for t in tables for i in dynamo.client.scan(TableName=t)["Items"]]
    own = [i for i in items if i.get("org_id") == org_id]
    locks = {i["lock_pk"] for i in own if "lock_pk" in i}
    own += [i for i in items if i.get("ticket_id") in locks]
    return sorted(own, key=lambda i: json.dumps(i, sort_keys=True))


@pytest.fixture
def api(cognito):
    return Api()


def open_organization(api, client, name, slug):
    """Registro, inicio de sesión, operador, evento con tres sesiones y un inscrito."""
    contact = {"email": f"admin@{slug}.demo", "contact_phone": f"+57 300 {slug}"}
    body = {
        "org_name": name,
        "organizer_name": f"Responsable {slug}",
        "password": PASSWORD,
        "privacy_accepted": True,
        **contact,
    }
    org = api("POST", "/orgs/register", body, expect=201)
    token = as_gateway(login(client, contact["email"], PASSWORD))
    organizer = SimpleNamespace(role="organizador", claims=token)

    body = {
        "display_name": f"Puerta {slug}",
        "email": f"puerta@{slug}.demo",
        "temporary_password": PASSWORD,
    }
    api("POST", "/orgs/operators", body, organizer, expect=201)
    token = as_gateway(login(client, body["email"], PASSWORD))
    operator = SimpleNamespace(role="operador", claims=token)

    course = {"course_id": COURSE, "course_name": f"Taller {slug}", "sessions": ["S01", "S02"]}
    api("POST", "/courses", course, organizer, expect=201)
    api("POST", f"/courses/{COURSE}/sessions", {"session_id": "S03"}, organizer, expect=200)
    body = {"course_id": COURSE, "session_id": "S01", "privacy_accepted": True, **PERSON}
    ticket = api("POST", "/tickets", body, organizer, expect=201)
    return SimpleNamespace(
        id=org["org_id"], organizer=organizer, operator=operator, ticket=ticket["ticket_id"]
    )


def open_both(api, client):
    return (
        open_organization(api, client, "Academia Nails", "nails"),
        open_organization(api, client, "Ziruma Eventos", "ziruma"),
    )


@pytest.fixture
def orgs(api, cognito):
    return open_both(api, cognito)


def enroll(api, org, session_id="S01", **person):
    body = {"course_id": COURSE, "session_id": session_id, "privacy_accepted": True}
    return api("POST", "/tickets", {**body, **PERSON, **person}, org.organizer)


def check_in(api, org, ticket_id, session_id="S01", scan_id="scan-1", user=None):
    body = {"course_id": COURSE, "session_id": session_id, "scan_id": scan_id}
    return api("POST", f"/tickets/{ticket_id}/validate", body, user or org.operator)


# --- Recorrido ---------------------------------------------------------------------


def run_event_day(api, org):
    boss, door = org.organizer, org.operator

    # El operador prepara la puerta.
    assert api("GET", "/orgs/profile", user=door)["display_name"] == "Puerta nails"
    (course,) = api("GET", "/courses", user=door)["courses"]
    assert (course["course_name"], course["sessions"]) == ("Taller nails", ["S01", "S02", "S03"])

    # El asistente abre su pase y entra; un reintento no lo rechaza, otro escaneo sí.
    assert api("GET", f"/tickets/{org.ticket}")["status"] == "registrado"
    assert check_in(api, org, org.ticket, "S02")["error_code"] == "WRONG_SESSION"
    entry = check_in(api, org, org.ticket)
    assert check_in(api, org, org.ticket) == entry
    again = check_in(api, org, org.ticket, scan_id="scan-2")
    assert (again["error_code"], again["checked_in_at"]) == ("ALREADY_USED", entry["checked_in_at"])
    assert api("GET", f"/tickets/{org.ticket}")["status"] == "ingresado"

    # Otra persona se inscribe, se anula y se reinscribe con un código nuevo.
    first = enroll(api, org, attendee_id="ana@correo.co", attendee_name="Ana Ñañez")
    duplicated = enroll(api, org, attendee_id=" ANA@correo.co ", attendee_name="Ana")
    assert duplicated["existing_ticket_id"] == first["ticket_id"]
    api("PATCH", f"/tickets/{first['ticket_id']}/cancel", user=boss, expect=200)
    assert check_in(api, org, first["ticket_id"])["error_code"] == "TICKET_CANCELLED"
    second = enroll(api, org, attendee_id="ana@correo.co", attendee_name="Ana Ñañez")
    assert second["ticket_id"] != first["ticket_id"]
    enroll(api, org, "S02")

    # El operador ve el aforo; el organizador, el consolidado.
    summary = f"/courses/{COURSE}/summary"
    live = api("GET", summary, user=door, query={"session_id": "S01"})
    assert (live["summary"]["checked_in"], live["summary"]["total_active"]) == (1, 2)
    report = api("GET", summary, user=boss)
    assert report["global_summary"] == {
        "total_sessions": 3,
        "total_active_enrollments": 3,
        "total_checked_in": 1,
        "total_cancelled": 1,
        "attendance_rate_pct": 33.3,
    }
    assert [
        (a["attendee_name"], a["sessions_attended"], a["total_sessions"])
        for a in report["by_attendee"]
    ] == [("Ana Ñañez", 0, 1), ("Laura Martínez", 1, 2)]

    # Al archivar se cierra la puerta, pero el informe sigue disponible.
    api("PATCH", f"/courses/{COURSE}", {"status": "archivado"}, boss, expect=200)
    assert check_in(api, org, second["ticket_id"])["error_code"] == "COURSE_ARCHIVED"
    assert enroll(api, org, "S03")["error_code"] == "COURSE_ARCHIVED"
    assert api("GET", summary, user=boss)["global_summary"] == report["global_summary"]


# --- Aislamiento entre organizaciones ---------------------------------------------------


def test_un_dia_de_evento(api, orgs):
    run_event_day(api, orgs[0])


def attack(api, a, b):
    """A usa todos sus permisos sobre los códigos que comparte con B."""
    before = rows(b.id)

    # A intenta operar sobre el pase de B con sus dos roles, y con org_id falso.
    for user in (a.organizer, a.operator):
        body = {"course_id": COURSE, "session_id": "S01", "org_id": b.id}
        stolen = api("POST", f"/tickets/{b.ticket}/validate", body, user, expect=403)
        assert (stolen["error_code"], set(stolen)) == ("FORBIDDEN_ORG", {"error_code", "message"})
    api("PATCH", f"/tickets/{b.ticket}/cancel", {"org_id": b.id}, a.organizer, expect=403)

    # Cada cambio de A sobre el mismo código de evento afecta solo a A.
    api("PATCH", "/orgs/profile", {"org_name": "Cambio de A", "org_id": b.id}, a.organizer)
    api(
        "PATCH",
        f"/courses/{COURSE}",
        {"course_name": "Evento de A", "org_id": b.id},
        a.organizer,
        expect=200,
    )
    api(
        "POST",
        f"/courses/{COURSE}/sessions",
        {"session_id": "S30", "org_id": b.id},
        a.organizer,
        expect=200,
    )
    check_in(api, a, a.ticket)
    enroll(api, a, "S02")
    api("PATCH", f"/courses/{COURSE}", {"status": "archivado"}, a.organizer, expect=200)

    assert rows(b.id) == before
    assert check_in(api, b, b.ticket)["status"] == "ingresado"


def test_dos_organizaciones_con_los_mismos_codigos_no_se_cruzan(api, orgs):
    attack(api, *orgs)


def test_ninguna_lectura_devuelve_datos_de_otra_organizacion(api, orgs):
    a, b = orgs
    api.history.clear()
    summary = f"/courses/{COURSE}/summary"
    for user in (a.organizer, a.operator):
        for path in ("/orgs/profile", "/orgs/operators", "/courses", summary):
            api("GET", path, user=user, query={"org_id": b.id})
        api("GET", summary, user=user, query={"session_id": "S01", "org_id": b.id})
    text = json.dumps([entry[-1] for entry in api.history], ensure_ascii=False)
    for foreign in (b.id, b.ticket, "ziruma", "Ziruma"):
        assert foreign not in text


# --- Datos personales -------------------------------------------------------------------


def test_barrido_de_datos_personales(api, cognito, capsys):
    """Repite todo, desde el registro, y revisa cada respuesta y cada línea de log."""
    a, b = open_both(api, cognito)
    run_event_day(api, a)
    # Se reabre el evento de A con un pase sin usar para repetir también los intentos de cruce.
    api("PATCH", f"/courses/{COURSE}", {"status": "activo"}, a.organizer, expect=200)
    a.ticket = enroll(api, a, attendee_id="3040506070", attendee_name="Nora Díaz")["ticket_id"]
    attack(api, a, b)
    api("GET", "/orgs/operators", user=a.operator, expect=403)
    api("GET", f"/courses/{COURSE}/summary", user=a.operator, expect=403)

    contacts = [PASSWORD, "admin@", "puerta@", "+57 300", "Responsable"]
    documents = [PERSON["attendee_id"], "ana@correo.co", "3040506070"]
    limited = [e for e in api.history if e[0] == "operador" or e[2] == "/tickets/{ticket_id}"]
    assert {entry[0] for entry in limited} == {"operador", "público"}
    for role, method, path, status, data in api.history:
        text = json.dumps(data, ensure_ascii=False)
        where = f"{role} {method} {path} {status}"
        assert not INTERNAL & all_keys(data), where
        assert not [s for s in (PASSWORD, "ENR#") if s in text], where
        if (role, method, path, status, data) in limited:
            assert not [s for s in contacts + documents if s in text], where
            assert not {"attendee_id", "email", "contact_phone"} & all_keys(data), where

    output = capsys.readouterr().out
    assert len(output.splitlines()) == len(api.history)
    codes = {e[-1]["ticket_id"] for e in api.history if "ticket_id" in e[-1]}
    assert codes
    names = [PERSON["attendee_name"], "Ana Ñañez", "Nora Díaz", "ENR#", "eyJ"]
    assert not [s for s in [*contacts, *documents, *names, *codes] if s in output]
