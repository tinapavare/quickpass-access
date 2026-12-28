"""Validación de entradas. Todo identificador se valida antes de tocar DynamoDB."""

import re
import unicodedata

from shared import config
from shared.errors import ApiError

TICKET_ID = re.compile(r"QP-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}", re.ASCII)
COURSE_ID = re.compile(r"[A-Za-z0-9_-]{2,64}", re.ASCII)
SESSION_ID = re.compile(r"[A-Za-z0-9_-]{1,32}", re.ASCII)
EMAIL = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
PASSWORD = re.compile(r"(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}", re.ASCII)
PASSWORD_MESSAGE = (
    "La contraseña debe tener al menos 8 caracteres, "  # noqa: S105 - mensaje, no clave
    "incluyendo mayúscula, minúscula y número."
)
EMAIL_MAX = 128  # Límite de Cognito para el nombre de usuario
ORG_TYPES = ("clases", "academia", "reunion", "empresa")
SCAN_ID_MAX = 64


def _code(value, pattern: re.Pattern, message: str) -> str:
    """Quita espacios, exige ASCII, pasa a mayúsculas y aplica el patrón completo.

    El control ASCII va antes de `upper()`: sin él, "ſ01" se convertiría en "S01".
    `fullmatch` evita que `$` acepte un salto de línea final.
    """
    if isinstance(value, str):
        clean = value.strip(" ")
        if clean.isascii():
            clean = clean.upper()
            if pattern.fullmatch(clean):
                return clean
    raise ApiError("INVALID_PAYLOAD", message)


def ticket_id(value) -> str:
    """Rechaza cualquier clave que no sea un pase, en especial los candados ENR#<hash>."""
    return _code(
        value, TICKET_ID, "El código de pase no tiene un formato válido (ej. QP-9F4A-8C12)."
    )


def course_id(value) -> str:
    """Rechaza las claves reservadas #PROFILE y #OPERATOR#* de quickpass_courses."""
    return _code(
        value,
        COURSE_ID,
        "course_id debe tener entre 2 y 64 caracteres alfanuméricos, guiones o guiones bajos.",
    )


def session_id(value) -> str:
    return _code(
        value,
        SESSION_ID,
        "session_id debe tener entre 1 y 32 caracteres alfanuméricos, guiones o guiones bajos.",
    )


def sessions(value) -> list[str]:
    """Lista de 1 a 30 sesiones, sin repetidas y en el orden recibido."""
    if not isinstance(value, list) or not 1 <= len(value) <= config.MAX_SESSIONS:
        raise ApiError("INVALID_PAYLOAD", "Un evento debe tener entre 1 y 30 sesiones.")
    return list(dict.fromkeys(session_id(item) for item in value))


def course_name(value) -> str:
    return text(value, 3, 120, "El nombre del evento debe tener entre 3 y 120 caracteres.")


def text(value, minimum: int, maximum: int, message: str) -> str:
    """Texto sin espacios en los extremos ni caracteres de control."""
    if isinstance(value, str):
        clean = value.strip()
        # Cc: control. Cs: mitades de un par UTF-16, que DynamoDB no puede guardar.
        if any(unicodedata.category(c) in {"Cc", "Cs"} for c in clean):
            raise ApiError(
                "INVALID_PAYLOAD",
                "El texto contiene tabuladores, saltos de línea u otros caracteres no permitidos.",
            )
        if minimum <= len(clean) <= maximum:
            return clean
    raise ApiError("INVALID_PAYLOAD", message)


def attendee_id(value) -> str:
    """Correo o documento en minúsculas, para agrupar a la persona entre sesiones (RN-05)."""
    message = "attendee_id debe tener entre 3 y 120 caracteres."
    clean = text(value, 3, 120, message)
    return text(clean.lower(), 3, 120, message)


def privacy_accepted(
    value, message="Debes confirmar la autorización de tratamiento de datos (Habeas Data)."
) -> None:
    """Exige el booleano `true`: "true" o 1 no cuentan como autorización expresa."""
    if value is not True:
        raise ApiError("INVALID_PAYLOAD", message)


def email(value) -> str:
    message = "Ingresa un correo electrónico válido."
    clean = text(value, 3, EMAIL_MAX, message).lower()
    if len(clean) > EMAIL_MAX or not EMAIL.fullmatch(clean):
        raise ApiError("INVALID_PAYLOAD", message)
    return clean


def password(value) -> str:
    """Misma política que el User Pool. No se recorta: un espacio puede ser intencional."""
    if not isinstance(value, str) or not PASSWORD.fullmatch(value):
        raise ApiError("INVALID_PAYLOAD", PASSWORD_MESSAGE)
    return value


def org_type(value) -> str:
    if value not in ORG_TYPES:
        raise ApiError("INVALID_PAYLOAD", "El tipo debe ser clases, academia, reunion o empresa.")
    return value


def scan_id(body: dict) -> str:
    """Identificador idempotente opcional. Devuelve "" si no se envió."""
    value = body.get("scan_id", "")
    if not isinstance(value, str) or len(value) > SCAN_ID_MAX or not value.isprintable():
        raise ApiError("INVALID_PAYLOAD", "scan_id debe ser un texto de máximo 64 caracteres.")
    return value.strip()
