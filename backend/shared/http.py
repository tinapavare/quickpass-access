"""Adaptador de API Gateway REST (AWS_PROXY): rutas, RBAC, body JSON y respuestas."""

import base64
import json
import math
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field

from shared import auth, log
from shared.errors import ApiError

HEADERS = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
}

_cold_start = True


@dataclass
class Request:
    event: dict
    request_id: str
    context: object = None
    identity: auth.Identity | None = None
    log_fields: dict = field(default_factory=dict)

    def path(self, name: str):
        """Valor crudo: un identificador válido no contiene "%", así que no se decodifica."""
        return (self.event.get("pathParameters") or {}).get(name)

    def query(self, name: str):
        return (self.event.get("queryStringParameters") or {}).get(name)

    def remaining_seconds(self) -> float:
        """Tiempo que le queda a la Lambda. Fuera de AWS no hay límite."""
        remaining = getattr(self.context, "get_remaining_time_in_millis", None)
        return remaining() / 1000 if remaining else math.inf

    def json(self) -> dict:
        """Body como objeto JSON. Cualquier otra cosa responde 400."""
        raw = self.event.get("body")
        try:
            if raw and self.event.get("isBase64Encoded"):
                raw = base64.b64decode(raw, validate=True).decode("utf-8")
            body = json.loads(raw) if raw else None
        except (ValueError, RecursionError):
            body = None
        if not isinstance(body, dict):
            raise ApiError("INVALID_PAYLOAD", "El cuerpo de la solicitud debe ser un objeto JSON.")
        return body


@dataclass(frozen=True)
class Route:
    """Ruta de una Lambda. `roles=None` la hace pública y debe escribirse de forma explícita."""

    handler: Callable[[Request], tuple[int, dict]]
    roles: frozenset[str] | None


def _response(status: int, body: dict) -> dict:
    return {
        "statusCode": status,
        "headers": dict(HEADERS),
        "body": json.dumps(body, ensure_ascii=False, separators=(",", ":")),
    }


def _dispatch(request: Request, routes: dict[tuple[str, str], Route]) -> tuple[int, dict]:
    key = (request.event.get("httpMethod"), request.event.get("resource"))
    if key not in routes:
        raise LookupError("Ruta no configurada en la Lambda")
    route = routes[key]
    if route.roles is not None:
        request.identity = auth.identity_from_event(request.event)
        auth.require_role(request.identity, route.roles)
    return route.handler(request)


def create_handler(routes: dict[tuple[str, str], Route]) -> Callable[[dict, object], dict]:
    """Crea el `lambda_handler`: 401 → 403 → lógica, con un log por invocación."""

    def lambda_handler(event: dict, context: object) -> dict:
        global _cold_start
        started = time.perf_counter()
        cold, _cold_start = _cold_start, False
        request = Request(
            event, getattr(context, "aws_request_id", "") or str(uuid.uuid4()), context
        )
        level, code, failure = "INFO", None, {}
        try:
            status, body = _dispatch(request, routes)
        except ApiError as error:
            status, body, code = error.status, error.to_body(), error.error_code
            if error.__cause__:  # Conserva la causa técnica de un error traducido
                failure = {"aws_error_code": log.aws_error_code(error.__cause__)}
        except Exception as error:  # noqa: BLE001 - toda falla inesperada responde 500 con JSON
            level, failure = "ERROR", log.exception_fields(error)
            api_error = ApiError(
                "INTERNAL_ERROR",
                "El servicio no pudo responder en este momento. Intenta de nuevo en unos segundos.",
            )
            status, body, code = api_error.status, api_error.to_body(), api_error.error_code

        identity = request.identity
        fields = {
            "request_id": request.request_id,
            "route": f"{event.get('httpMethod')} {event.get('resource')}",
            "status": status,
            "error_code": code,
            "latency_ms": round((time.perf_counter() - started) * 1000, 1),
            "org_id": identity.org_id if identity else None,
            "role": identity.role if identity else None,
            "cold_start": cold,
        }
        log.emit(level, "request", **{**fields, **request.log_fields, **failure})
        return _response(status, body)

    lambda_handler.routes = routes  # Permite comparar las rutas con el contrato en las pruebas
    return lambda_handler
