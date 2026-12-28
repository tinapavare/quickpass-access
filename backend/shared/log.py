"""Logs JSON para CloudWatch. Solo se escriben los campos de la lista blanca."""

import hashlib
import json
import sys
import traceback

from shared import config

ALLOWED_FIELDS = frozenset(
    {
        "request_id",
        "route",
        "status",
        "error_code",
        "latency_ms",
        "org_id",
        "role",
        "cold_start",
        "ticket_ref",
        "user_sub",
        "error_type",
        "aws_error_code",
        "location",
    }
)


def emit(level: str, event: str, **fields) -> None:
    """Escribe una línea JSON. Un campo fuera de la lista se descarta para no filtrar PII."""
    record = {
        "timestamp": config.to_iso(config.utc_now()),
        "level": level,
        "event": event,
        "function": config.FUNCTION_NAME,
    }
    record.update({k: v for k, v in fields.items() if k in ALLOWED_FIELDS and v is not None})
    sys.stdout.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def ticket_ref(ticket_id: str) -> str:
    """Referencia corta para correlacionar logs sin revelar el código del pase."""
    return hashlib.sha256(ticket_id.encode()).hexdigest()[:8]


def aws_error_code(error: BaseException) -> str | None:
    response = getattr(error, "response", None)
    return response.get("Error", {}).get("Code") if isinstance(response, dict) else None


def exception_fields(error: BaseException) -> dict:
    """Tipo, código AWS y ubicación. El mensaje se omite porque puede contener datos personales."""
    fields = {"error_type": type(error).__name__}
    code = aws_error_code(error)
    if code:
        fields["aws_error_code"] = code
    frames = traceback.extract_tb(error.__traceback__)
    own = [f for f in frames if "shared" in f.filename or "lambdas" in f.filename] or frames
    if own:
        name = own[-1].filename.replace("\\", "/").rsplit("/", 1)[-1]
        fields["location"] = f"{name}:{own[-1].lineno}"
    return fields
