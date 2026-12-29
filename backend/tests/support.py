"""Datos y utilidades que comparten las pruebas."""

import base64
import importlib
import json
from functools import cache
from pathlib import Path
from types import SimpleNamespace

from shared import config, dynamo, ids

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


@cache
def all_routes() -> dict[tuple[str, str], tuple[str, object]]:
    """Rutas que declaran las 7 Lambdas: (método, ruta) → (función, Route)."""
    found = {}
    for path in sorted((BACKEND / "lambdas").glob("*/handler.py")):
        function = path.parent.name
        module = importlib.import_module(f"lambdas.{function}.handler")
        for key, route in module.lambda_handler.routes.items():
            assert key not in found, f"{key} está en dos Lambdas"
            found[key] = (function, route)
    return found


# Una petición válida por operación. `path` y `query` solo donde la ruta los usa.
VALID_REQUESTS = {
    ("POST", "/orgs/register"): {
        "body": {
            "org_name": "Clases de Cocina",
            "email": "nueva@ejemplo.com",
            "password": "Segura2026",
            "privacy_accepted": True,
        }
    },
    ("GET", "/orgs/profile"): {},
    ("PATCH", "/orgs/profile"): {"body": {"org_name": "Nuevo Nombre"}},
    ("GET", "/orgs/operators"): {},
    ("POST", "/orgs/operators"): {
        "body": {
            "display_name": "Portería",
            "email": "puerta9@nails.demo",
            "temporary_password": "Puerta2026",
        }
    },
    ("GET", "/courses"): {},
    ("POST", "/courses"): {"body": {"course_id": "NUEVO", "course_name": "Curso nuevo"}},
    ("PATCH", "/courses/{course_id}"): {
        "path": {"course_id": COURSE},
        "body": {"status": "archivado"},
    },
    ("POST", "/courses/{course_id}/sessions"): {
        "path": {"course_id": COURSE},
        "body": {"session_id": "S09"},
    },
    ("GET", "/courses/{course_id}/summary"): {
        "path": {"course_id": COURSE},
        "query": {"session_id": "S01"},
    },
    ("POST", "/tickets"): {
        "body": {
            "course_id": COURSE,
            "session_id": "S01",
            "attendee_id": ATTENDEE,
            "attendee_name": "Laura Martínez",
            "privacy_accepted": True,
        }
    },
    ("GET", "/tickets/{ticket_id}"): {"path": {"ticket_id": TICKET}},
    ("POST", "/tickets/{ticket_id}/validate"): {
        "path": {"ticket_id": TICKET},
        "body": {"course_id": COURSE, "session_id": "S01"},
    },
    ("PATCH", "/tickets/{ticket_id}/cancel"): {"path": {"ticket_id": TICKET}},
}


def send_valid(key: tuple[str, str], user: dict | None, **changes) -> tuple[int, dict]:
    """Envía la petición válida de una operación con la identidad indicada."""
    function, _ = all_routes()[key]
    event = make_event(*key, claims=user, **{**VALID_REQUESTS[key], **changes})
    status, data, _ = invoke(function, event)
    return status, data


def login(client, email: str, password: str) -> dict:
    """Inicia sesión como lo hará el frontend y devuelve los claims del ID Token."""
    app = client.create_user_pool_client(
        UserPoolId=config.USER_POOL_ID,
        ClientName="web",
        ExplicitAuthFlows=["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
    )["UserPoolClient"]["ClientId"]
    token = client.initiate_auth(
        ClientId=app,
        AuthFlow="USER_PASSWORD_AUTH",
        AuthParameters={"USERNAME": email, "PASSWORD": password},
    )["AuthenticationResult"]["IdToken"]
    payload = token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))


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
