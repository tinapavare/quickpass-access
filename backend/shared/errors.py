"""Errores de negocio alineados con `ErrorCode` de docs/openapi.yaml."""

ERROR_STATUS = {
    "INVALID_PAYLOAD": 400,
    "UNAUTHORIZED": 401,
    "FORBIDDEN_ORG": 403,
    "FORBIDDEN_ROLE": 403,
    "ORG_NOT_FOUND": 404,
    "TICKET_NOT_FOUND": 404,
    "COURSE_NOT_FOUND": 404,
    "SESSION_NOT_FOUND": 404,
    "ALREADY_USED": 409,
    "WRONG_SESSION": 409,
    "TICKET_CANCELLED": 409,
    "ALREADY_CANCELLED": 409,
    "DUPLICATE_ENROLLMENT": 409,
    "COURSE_ALREADY_EXISTS": 409,
    "COURSE_ARCHIVED": 409,
    "SESSION_ALREADY_EXISTS": 409,
    "EMAIL_ALREADY_REGISTERED": 409,
    "TOO_MANY_REQUESTS": 429,
    "INTERNAL_ERROR": 500,
}

# Únicos campos adicionales que admite ConflictErrorResponse.
CONFLICT_CONTEXT = frozenset(
    {
        "ticket_status",
        "ticket_course_id",
        "ticket_session_id",
        "checked_in_at",
        "existing_ticket_id",
    }
)


class ApiError(Exception):
    """Error que se devuelve al cliente con su `error_code` y mensaje."""

    def __init__(self, error_code: str, message: str, **context):
        super().__init__(error_code)
        self.error_code = error_code
        self.status = ERROR_STATUS[error_code]
        self.message = message
        # Solo un 409 lleva contexto: un 403 nunca debe describir el pase de otra organización.
        if context and (self.status != 409 or not CONFLICT_CONTEXT.issuperset(context)):
            raise ValueError(f"Contexto no permitido para {error_code}")
        self.context = context

    def to_body(self) -> dict:
        return {"error_code": self.error_code, "message": self.message, **self.context}


def ticket_conflict(error_code: str, message: str, ticket: dict, **extra) -> ApiError:
    """409 sobre un pase de la propia organización, con los datos que muestra el escáner (RF-05)."""
    return ApiError(
        error_code,
        message,
        ticket_status=ticket["status"],
        ticket_course_id=ticket["course_id"],
        ticket_session_id=ticket["session_id"],
        checked_in_at=ticket.get("checked_in_at"),
        **extra,
    )
