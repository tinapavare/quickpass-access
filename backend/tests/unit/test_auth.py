import pytest
from support import claims, make_event

from shared import auth
from shared.errors import ApiError


def identity(**kwargs):
    return auth.identity_from_event(make_event("GET", "/courses", claims=claims(**kwargs)))


@pytest.mark.parametrize(
    ("groups", "role"),
    [
        ("Organizador", "organizador"),
        ("Operador", "operador"),
        ("[Organizador]", "organizador"),
        ("Otro,Organizador", "organizador"),
        ("[Otro Operador]", "operador"),
        (["Organizador"], "organizador"),
        ("Organizador,Operador", "operador"),
    ],
)
def test_rol_desde_los_grupos(groups, role):
    assert identity(role=groups).role == role


def test_operator_id_usa_sub_si_falta_el_claim():
    assert identity(operator_id=None).operator_id == "3f1c2a7e-0000-4000-8000-000000000001"


@pytest.mark.parametrize(
    "changes",
    [
        {"org_id": None},
        {"org_id": ""},
        {"org_id": "ORG-A#B"},
        {"org_id": 7},
        {"role": ""},
        {"role": "organizador-falso"},
        {"role": 3},
        {"operator_id": None, "sub": None},
        {"token_use": "access"},
        {"token_use": None},
    ],
)
def test_claims_insuficientes_responden_401(changes):
    with pytest.raises(ApiError) as error:
        identity(**changes)
    assert error.value.error_code == "UNAUTHORIZED"


@pytest.mark.parametrize("context", [None, {}, {"authorizer": None}, {"authorizer": {}}])
def test_sin_authorizer_responde_401(context):
    with pytest.raises(ApiError) as error:
        auth.identity_from_event({"requestContext": context})
    assert error.value.status == 401


def test_require_role():
    auth.require_role(identity(role="organizador"), frozenset({auth.ORGANIZER}))
    with pytest.raises(ApiError) as error:
        auth.require_role(identity(), frozenset({auth.ORGANIZER}))
    assert (error.value.status, error.value.error_code) == (403, "FORBIDDEN_ROLE")
