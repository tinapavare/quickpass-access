"""Matriz de permisos: las 12 operaciones privadas contra cada tipo de identidad."""

import pytest
from support import VALID_REQUESTS, all_routes, claims, send_valid

# Escrita a mano, no derivada del código: si alguien cambia un permiso, esta tabla lo delata.
OPERATOR_ALLOWED = {
    ("GET", "/orgs/profile"),
    ("GET", "/courses"),
    ("GET", "/courses/{course_id}/summary"),  # Solo con session_id
    ("POST", "/tickets/{ticket_id}/validate"),
}
ORGANIZER_ONLY = {
    ("PATCH", "/orgs/profile"),
    ("GET", "/orgs/operators"),
    ("POST", "/orgs/operators"),
    ("POST", "/courses"),
    ("PATCH", "/courses/{course_id}"),
    ("POST", "/courses/{course_id}/sessions"),
    ("POST", "/tickets"),
    ("PATCH", "/tickets/{ticket_id}/cancel"),
}
PRIVATE = sorted(OPERATOR_ALLOWED | ORGANIZER_ONLY)

INVALID_IDENTITIES = {
    "sin authorizer": None,
    "sin claims": {},
    "sin org_id": claims(org_id=None),
    "org_id con separador": claims(org_id="ORG-A#B"),
    "access token": claims(token_use="access"),
    "sin token_use": claims(token_use=None),
    "sin grupo": claims(role=None),
    "grupo desconocido": claims(role="Administrador"),
    "sin operador ni sub": claims(operator_id=None, sub=None),
}


def test_la_matriz_cubre_todas_las_rutas_privadas():
    private = {key for key, (_, route) in all_routes().items() if route.roles is not None}
    assert private == set(PRIVATE)
    assert len(PRIVATE) == 12


@pytest.mark.parametrize("identity", INVALID_IDENTITIES)
@pytest.mark.parametrize("key", PRIVATE)
def test_identidad_invalida(no_dynamo, key, identity):
    status, data = send_valid(key, INVALID_IDENTITIES[identity])
    assert (status, data["error_code"]) == (401, "UNAUTHORIZED")


@pytest.mark.parametrize("role", ["operador", "Organizador,Operador"])
@pytest.mark.parametrize("key", sorted(ORGANIZER_ONLY))
def test_vetado_al_operador(no_dynamo, key, role):
    status, data = send_valid(key, claims(role=role))
    assert (status, data["error_code"]) == (403, "FORBIDDEN_ROLE")


def test_el_consolidado_esta_vetado_al_operador(no_dynamo):
    status, _ = send_valid(("GET", "/courses/{course_id}/summary"), claims(), query=None)
    assert status == 403


@pytest.mark.parametrize(
    ("role", "key"),
    [("organizador", key) for key in PRIVATE]
    + [("operador", key) for key in sorted(OPERATOR_ALLOWED)],
)
def test_los_permitidos_superan_el_control(cognito, role, key):
    """Sin datos cargados, lo permitido responde 200, 201 o 404, nunca 401 ni 403."""
    assert send_valid(key, claims(role=role))[0] in {200, 201, 404}


def test_un_rol_en_el_body_no_da_permisos(no_dynamo):
    body = {**VALID_REQUESTS["POST", "/courses"]["body"], "role": "organizador"}
    assert send_valid(("POST", "/courses"), claims(), body=body)[0] == 403
