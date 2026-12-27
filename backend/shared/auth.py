"""Identidad y RBAC a partir de los claims que API Gateway ya verificó contra Cognito."""

import re
from dataclasses import dataclass

from shared.errors import ApiError

ORGANIZER = "organizador"
OPERATOR = "operador"
STAFF = frozenset({ORGANIZER, OPERATOR})

_GROUP_ROLES = {"Organizador": ORGANIZER, "Operador": OPERATOR}
_ORG_ID = re.compile(r"ORG-[A-Z0-9-]{4,32}", re.ASCII)


@dataclass(frozen=True)
class Identity:
    org_id: str
    operator_id: str
    role: str


def _parse_groups(raw) -> set[str]:
    """API Gateway REST entrega `cognito:groups` como texto; se acepta también una lista."""
    if isinstance(raw, str):
        raw = re.split(r"[,\s]+", raw.strip().strip("[]"))
    if not isinstance(raw, (list, tuple)):
        return set()
    return {str(group).strip() for group in raw if str(group).strip()}


def _text(value) -> str:
    return value.strip() if isinstance(value, str) else ""


def identity_from_event(event: dict) -> Identity:
    """Construye la identidad solo desde el JWT. Nunca mira el body ni la query."""
    context = event.get("requestContext") or {}
    claims = (context.get("authorizer") or {}).get("claims") or {}

    org_id = _text(claims.get("custom:org_id"))
    operator_id = _text(claims.get("custom:operator_id")) or _text(claims.get("sub"))
    roles = {
        _GROUP_ROLES[g] for g in _parse_groups(claims.get("cognito:groups")) if g in _GROUP_ROLES
    }

    if (
        claims.get("token_use", "id") != "id"
        or not _ORG_ID.fullmatch(org_id)
        or not operator_id
        or not roles
    ):
        raise ApiError(
            "UNAUTHORIZED", "Tu sesión no está activa o venció. Inicia sesión nuevamente."
        )
    # Con ambos grupos se aplica el de menor privilegio.
    return Identity(org_id, operator_id, OPERATOR if OPERATOR in roles else ORGANIZER)


def require_role(identity: Identity, allowed: frozenset[str]) -> None:
    if identity.role not in allowed:
        raise ApiError(
            "FORBIDDEN_ROLE",
            "Tu cuenta tiene rol de Operador en puerta y no tiene permisos para esta acción.",
        )
