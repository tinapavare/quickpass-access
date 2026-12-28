"""Variables de entorno, constantes de negocio y marcas de tiempo en UTC."""

import os
from datetime import UTC, datetime

COURSES_TABLE = os.environ.get("COURSES_TABLE", "quickpass_courses")
TICKETS_TABLE = os.environ.get("TICKETS_TABLE", "quickpass_tickets")
TICKETS_GSI = os.environ.get("TICKETS_GSI", "org-course-session-index")
USER_POOL_ID = os.environ.get("USER_POOL_ID", "")  # Solo la usa qp-orgs
FUNCTION_NAME = os.environ.get("AWS_LAMBDA_FUNCTION_NAME", "local")

TTL_SECONDS = 365 * 24 * 60 * 60

STATUS_REGISTERED = "registrado"
STATUS_CHECKED_IN = "ingresado"
STATUS_CANCELLED = "anulado"

MAX_SESSIONS = 30

COURSE_ACTIVE = "activo"
COURSE_ARCHIVED = "archivado"


def utc_now() -> datetime:
    return datetime.now(UTC)


def to_iso(moment: datetime) -> str:
    """UTC ISO-8601 con milisegundos, igual que `Date.toISOString()` en el frontend."""
    return (
        moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"
    )


def expires_at(moment: datetime) -> int:
    """Epoch en segundos para el TTL de 12 meses (RN-03, Habeas Data)."""
    return int(moment.timestamp()) + TTL_SECONDS
