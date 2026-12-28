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
