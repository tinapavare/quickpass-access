"""Datos y utilidades que comparten las pruebas."""

import importlib
import json
from pathlib import Path
from types import SimpleNamespace

from shared import dynamo, ids

BACKEND = Path(__file__).resolve().parents[1]
OPENAPI = BACKEND.parent / "docs" / "openapi.yaml"

ORG = "ORG-NAILS-CO"
OTHER_ORG = "ORG-ZIRUMA"
COURSE = "CURSO-MANICURA-DIC"
TICKET = "QP-9F4A-8C12"
ATTENDEE = "laura.martinez@ejemplo.com"
GROUPS = {"organizador": "Organizador", "operador": "Operador"}


def claims(org_id=ORG, role="operador", operator_id="nails-puerta-01", **extra) -> dict:
    values = {
        "sub": "3f1c2a7e-0000-4000-8000-000000000001",
        "token_use": "id",
        "email": "puerta@nails.demo",
        "custom:org_id": org_id,
        "custom:operator_id": operator_id,
        "cognito:groups": GROUPS.get(role, role) if isinstance(role, str) else role,
        **extra,
    }
    return {k: v for k, v in values.items() if v is not None}


def make_event(method, resource, *, path=None, body=None, query=None, claims=None) -> dict:
    """Evento de API Gateway REST con integración AWS_PROXY."""
    context = {"authorizer": {"claims": claims}} if claims is not None else {}
    return {
        "httpMethod": method,
        "resource": resource,
        "pathParameters": path,
        "queryStringParameters": query,
        "requestContext": context,
        "isBase64Encoded": False,
        "body": body if body is None or isinstance(body, str) else json.dumps(body),
    }


def invoke(function: str, event: dict, request_id="req-1", **context) -> tuple[int, dict, dict]:
    module = importlib.import_module(f"lambdas.{function}.handler")
    response = module.lambda_handler(event, SimpleNamespace(aws_request_id=request_id, **context))
    return response["statusCode"], json.loads(response["body"]), response


def put_course(
    org_id=ORG, course_id=COURSE, sessions=("S01", "S02"), status="activo", **changes
) -> None:
    dynamo.client.put_item(
        TableName="quickpass_courses",
        Item=dynamo.to_item(
            {
                "org_id": org_id,
                "course_id": course_id,
                "course_name": "Taller Intensivo de Manicura Rusa",
                "sessions": list(sessions),
                "status": status,
                "created_at": "2026-12-15T12:00:00.000Z",
                **changes,
            }
        ),
    )


def put_ticket(ticket_id=TICKET, org_id=ORG, course_id=COURSE, session_id="S01", **changes) -> dict:
    item = {
        "ticket_id": ticket_id,
        "org_id": org_id,
        "org_course_pk": f"{org_id}#{course_id}",
        "course_id": course_id,
        "course_name": "Taller Intensivo de Manicura Rusa",
        "session_id": session_id,
        "attendee_id": ATTENDEE,
        "attendee_name": "Laura Martínez",
        "status": "registrado",
        "lock_pk": ids.lock_pk(org_id, course_id, session_id, ATTENDEE),
        "privacy_accepted_at": "2026-12-18T14:00:00.000Z",
        "created_at": "2026-12-18T14:00:00.000Z",
        "expires_at": 1829138400,
        **changes,
    }
    dynamo.client.put_item(TableName="quickpass_tickets", Item=dynamo.to_item(item))
    return item


def put_lock(ticket: dict, **changes) -> None:
    lock = {
        "ticket_id": ticket["lock_pk"],
        "ticket_id_ref": ticket["ticket_id"],
        "expires_at": ticket["expires_at"],
        **changes,
    }
    dynamo.client.put_item(TableName="quickpass_tickets", Item=dynamo.to_item(lock))


class WrappedClient:
    """Cliente real con algunas operaciones reemplazadas, para inyectar fallos."""

    def __init__(self, real, **operations):
        self._real = real
        self.__dict__.update(operations)

    def __getattr__(self, name):
        return getattr(self._real, name)


def get_ticket(ticket_id=TICKET) -> dict | None:
    response = dynamo.client.get_item(
        TableName="quickpass_tickets",
        Key=dynamo.to_item({"ticket_id": ticket_id}),
        ConsistentRead=True,
    )
    return dynamo.from_item(response.get("Item"))


def all_keys(value) -> set[str]:
    """Todas las claves de un JSON, a cualquier profundidad."""
    if isinstance(value, dict):
        return set(value) | {k for v in value.values() for k in all_keys(v)}
    if isinstance(value, list):
        return {k for v in value for k in all_keys(v)}
    return set()
