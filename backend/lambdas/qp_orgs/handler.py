"""Registro de organizaciones, perfil y operadores en puerta."""

from lambdas.qp_orgs.service import create_account
from shared import config, dynamo, ids, log, projections, validation
from shared.auth import OPERATOR, ORGANIZER, STAFF
from shared.errors import ApiError
from shared.http import Request, Route, create_handler

PROFILE = "#PROFILE"
OPERATOR_PREFIX = "#OPERATOR#"
_ORGANIZER_ONLY = frozenset({ORGANIZER})


def _org_name(value) -> str:
    return validation.text(
        value, 3, 100, "El nombre de tu organización debe tener entre 3 y 100 caracteres."
    )


def _optional_profile_fields(body: dict) -> dict:
    """Solo los campos enviados. `organizer_name` y `contact_phone` pueden ir vacíos."""
    fields = {}
    if "organizer_name" in body:
        fields["organizer_name"] = validation.text(
            body["organizer_name"], 0, 80, "organizer_name admite máximo 80 caracteres."
        )
    if "org_type" in body:
        fields["org_type"] = validation.org_type(body["org_type"])
    if "contact_phone" in body:
        fields["contact_phone"] = validation.text(
            body["contact_phone"], 0, 40, "contact_phone admite máximo 40 caracteres."
        )
    return fields


def _profile_not_found() -> ApiError:
    return ApiError("ORG_NOT_FOUND", "No se encontró el perfil de tu organización.")


def register_organization(request: Request) -> tuple[int, dict]:
    """Ruta pública. `org_id` y `operator_id` siempre se generan aquí, nunca vienen del cliente."""
    body = request.json()
    org_name = _org_name(body.get("org_name"))
    optional = _optional_profile_fields(body)
    email = validation.email(body.get("email"))
    password = validation.password(body.get("password"))
    validation.privacy_accepted(
        body.get("privacy_accepted"),
        "Debes aceptar el aviso de privacidad y tratamiento de datos para continuar.",
    )

    now = config.to_iso(config.utc_now())
    item = {
        "org_id": ids.new_org_id(org_name),
        "course_id": PROFILE,
        "org_name": org_name,
        "organizer_name": optional.get("organizer_name") or org_name,
        "org_type": optional.get("org_type", "clases"),
        "contact_phone": optional.get("contact_phone", ""),
        "email": email,
        "operator_id": ids.new_operator_id("org"),
        "privacy_accepted_at": now,
        "created_at": now,
    }
    request.log_fields["org_id"] = item["org_id"]
    create_account(request, email=email, password=password, group="Organizador", item=item)
    return 201, projections.organization_account(item)


def get_profile(request: Request) -> tuple[int, dict]:
    identity = request.identity
    key = {"org_id": identity.org_id, "course_id": PROFILE}
    if identity.role != OPERATOR:
        profile = dynamo.get_item(config.COURSES_TABLE, key)
        if profile is None:
            raise _profile_not_found()
        return 200, projections.organization_account(profile)

    # El correo y el teléfono del organizador ni siquiera se leen (RN-03).
    profile = dynamo.get_item(config.COURSES_TABLE, key, fields=("org_name", "org_type"))
    if profile is None:
        raise _profile_not_found()
    operator = dynamo.get_item(
        config.COURSES_TABLE,
        {"org_id": identity.org_id, "course_id": OPERATOR_PREFIX + identity.operator_id},
        fields=("display_name",),
    )
    if operator is None:
        log.emit(
            "WARNING",
            "OPERATOR_WITHOUT_RECORD",
            request_id=request.request_id,
            org_id=identity.org_id,
        )
    return 200, {
        "org_id": identity.org_id,
        "org_name": profile["org_name"],
        "org_type": profile["org_type"],
        "role": OPERATOR,
        "operator_id": identity.operator_id,
        "display_name": operator["display_name"] if operator else "Operador",
    }


def update_profile(request: Request) -> tuple[int, dict]:
    """Un campo omitido conserva su valor; uno vacío se guarda como ""."""
    body = request.json()
    changes = {
        "org_name": _org_name(body.get("org_name")),
        **_optional_profile_fields(body),
        "updated_at": config.to_iso(config.utc_now()),
    }
    profile = dynamo.update_existing(
        config.COURSES_TABLE, {"org_id": request.identity.org_id, "course_id": PROFILE}, changes
    )
    if profile is None:
        raise _profile_not_found()
    return 200, projections.organization_account(profile)


def create_operator(request: Request) -> tuple[int, dict]:
    body = request.json()
    display_name = validation.text(
        body.get("display_name"),
        2,
        80,
        "El nombre o puesto del operador debe tener entre 2 y 80 caracteres.",
    )
    email = validation.email(body.get("email"))
    password = validation.password(body.get("temporary_password"))

    operator_id = ids.new_operator_id("op")
    item = {
        "org_id": request.identity.org_id,  # Siempre la organización del JWT
        "course_id": OPERATOR_PREFIX + operator_id,
        "operator_id": operator_id,
        "display_name": display_name,
        "email": email,
        "status": "activo",
        "created_at": config.to_iso(config.utc_now()),
    }
    create_account(request, email=email, password=password, group="Operador", item=item)
    return 201, projections.operator_account(item)


def list_operators(request: Request) -> tuple[int, dict]:
    org_id = request.identity.org_id
    operators = dynamo.query_all(
        config.COURSES_TABLE,
        "org_id = :org AND begins_with(course_id, :prefix)",
        {":org": org_id, ":prefix": OPERATOR_PREFIX},
        fields=projections.OPERATOR_FIELDS,
        ConsistentRead=True,
    )
    operators.sort(key=lambda operator: operator["created_at"], reverse=True)
    return 200, {
        "org_id": org_id,
        "operators": [projections.operator_account(o) for o in operators],
    }


lambda_handler = create_handler(
    {
        ("POST", "/orgs/register"): Route(register_organization, roles=None),
        ("GET", "/orgs/profile"): Route(get_profile, roles=STAFF),
        ("PATCH", "/orgs/profile"): Route(update_profile, roles=_ORGANIZER_ONLY),
        ("GET", "/orgs/operators"): Route(list_operators, roles=_ORGANIZER_ONLY),
        ("POST", "/orgs/operators"): Route(create_operator, roles=_ORGANIZER_ONLY),
    }
)
