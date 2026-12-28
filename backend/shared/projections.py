"""Proyecciones por lista blanca: un atributo interno nunca sale por omisión."""

_TICKET = (
    "ticket_id",
    "org_id",
    "course_id",
    "course_name",
    "session_id",
    "attendee_id",
    "attendee_name",
    "status",
    "created_at",
    "checked_in_at",
    "operator_id",
    "cancelled_at",
    "cancelled_by",
)
_VALIDATED = (
    "ticket_id",
    "org_id",
    "course_id",
    "course_name",
    "session_id",
    "attendee_name",
    "status",
    "created_at",
    "checked_in_at",
    "operator_id",
)
COURSE_FIELDS = (
    "org_id",
    "course_id",
    "course_name",
    "sessions",
    "status",
    "created_at",
    "updated_at",
)
OPERATOR_FIELDS = ("operator_id", "org_id", "display_name", "email", "status", "created_at")
PUBLIC_TICKET_FIELDS = (
    "ticket_id",
    "course_id",
    "course_name",
    "session_id",
    "attendee_name",
    "status",
    "created_at",
    "checked_in_at",
)


def organization_account(item: dict) -> dict:
    """`OrganizationAccountResponse`, solo para el Organizador."""
    return {
        "org_id": item["org_id"],
        "org_name": item["org_name"],
        "organizer_name": item.get("organizer_name", ""),
        "org_type": item["org_type"],
        "contact_phone": item.get("contact_phone", ""),
        "email": item["email"],
        "role": "organizador",
        "operator_id": item["operator_id"],
        "display_name": f"Organizador · {item['org_name']}",
        "created_at": item["created_at"],
        "updated_at": item.get("updated_at"),
    }


def operator_account(item: dict) -> dict:
    """`OperatorAccount` del listado de operadores."""
    return {**{field: item[field] for field in OPERATOR_FIELDS}, "role": "operador"}


def course(item: dict) -> dict:
    """`Course` del catálogo."""
    return {field: item.get(field) for field in COURSE_FIELDS}


def ticket(item: dict) -> dict:
    """`Ticket` completo, solo para el Organizador."""
    return {field: item.get(field) for field in _TICKET}


def validated_ticket(item: dict, course_name: str | None = None) -> dict:
    """`ValidatedTicket`, sin `attendee_id` (RN-03)."""
    result = {field: item.get(field) for field in _VALIDATED}
    result["course_name"] = result["course_name"] or course_name
    return result


def public_ticket(item: dict) -> dict:
    """`PublicTicket` para el navegador del asistente."""
    return {field: item.get(field) for field in PUBLIC_TICKET_FIELDS}
