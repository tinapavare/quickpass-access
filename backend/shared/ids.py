"""Generación de identificadores y de la clave del candado de inscripción."""

import hashlib
import re
import secrets
import unicodedata

ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"  # 32 símbolos Crockford, sin I, L, O, U


def _random_block(length: int) -> str:
    return "".join(secrets.choice(ALPHABET) for _ in range(length))


def new_ticket_id() -> str:
    """QP-XXXX-XXXX con 40 bits de entropía."""
    return f"QP-{_random_block(4)}-{_random_block(4)}"


def new_org_id(org_name: str) -> str:
    """ORG-<PREFIJO>-<8 símbolos>: 40 bits aleatorios y un prefijo legible."""
    plain = "".join(
        c for c in unicodedata.normalize("NFD", org_name) if unicodedata.category(c) != "Mn"
    )
    words = re.findall(r"[A-Z0-9]+", plain.upper(), re.ASCII)
    prefix = words[0][:10] if words else "TENANT"
    return f"ORG-{prefix}-{_random_block(8)}"


def new_operator_id(prefix: str) -> str:
    """`org-…` para el organizador y `op-…` para el operador en puerta."""
    return f"{prefix}-{secrets.token_hex(4)}"


def lock_pk(org_id: str, course_id: str, session_id: str, attendee_id: str) -> str:
    """Clave del candado anti-duplicado (RN-06).

    No hay ambigüedad entre campos: los tres primeros no admiten "#". Una cédula se puede
    deducir de este hash por fuerza bruta, así que nunca se registra en logs.
    """
    raw = f"{org_id}#{course_id}#{session_id}#{attendee_id}"
    return "ENR#" + hashlib.sha256(raw.encode()).hexdigest()
