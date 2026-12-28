"""Entorno AWS simulado. Las credenciales ficticias impiden tocar una cuenta real."""

import os
import threading

os.environ.update(
    AWS_ACCESS_KEY_ID="testing",
    AWS_SECRET_ACCESS_KEY="testing",
    AWS_SESSION_TOKEN="testing",
    AWS_DEFAULT_REGION="us-east-1",
    COURSES_TABLE="quickpass_courses",
    TICKETS_TABLE="quickpass_tickets",
    TICKETS_GSI="org-course-session-index",
)
os.environ.pop("AWS_PROFILE", None)

import pytest
from moto import mock_aws

from shared import dynamo

GSI_FIELDS = [
    "org_id",
    "course_id",
    "course_name",
    "attendee_id",
    "attendee_name",
    "status",
    "created_at",
    "checked_in_at",
    "operator_id",
    "cancelled_at",
    "cancelled_by",
]


def _key(name, kind):
    return {"AttributeName": name, "KeyType": kind}


def _attributes(*names):
    return [{"AttributeName": n, "AttributeType": "S"} for n in names]


@pytest.fixture
def aws(monkeypatch):
    """Las 2 tablas, el Sparse GSI y el TTL del Blueprint.

    DynamoDB ejecuta cada operación de forma atómica, pero moto no: revisa la condición y escribe
    sin bloqueo. El candado por llamada reproduce esa garantía. Las lambdas siguen intercalando
    sus lecturas y escrituras, que es lo que miden las pruebas de concurrencia.
    """
    atomic = threading.Lock()
    call = dynamo.client._make_api_call

    def atomic_call(operation, parameters):
        with atomic:
            return call(operation, parameters)

    monkeypatch.setattr(dynamo.client, "_make_api_call", atomic_call)
    with mock_aws():
        dynamo.client.create_table(
            TableName="quickpass_courses",
            BillingMode="PAY_PER_REQUEST",
            KeySchema=[_key("org_id", "HASH"), _key("course_id", "RANGE")],
            AttributeDefinitions=_attributes("org_id", "course_id"),
        )
        dynamo.client.create_table(
            TableName="quickpass_tickets",
            BillingMode="PAY_PER_REQUEST",
            KeySchema=[_key("ticket_id", "HASH")],
            AttributeDefinitions=_attributes("ticket_id", "org_course_pk", "session_id"),
            GlobalSecondaryIndexes=[
                {
                    "IndexName": "org-course-session-index",
                    "KeySchema": [_key("org_course_pk", "HASH"), _key("session_id", "RANGE")],
                    "Projection": {"ProjectionType": "INCLUDE", "NonKeyAttributes": GSI_FIELDS},
                }
            ],
        )
        dynamo.client.update_time_to_live(
            TableName="quickpass_tickets",
            TimeToLiveSpecification={"Enabled": True, "AttributeName": "expires_at"},
        )
        yield dynamo.client


class _ForbiddenClient:
    def __getattr__(self, name):
        raise AssertionError(f"No debía llamarse a DynamoDB: {name}")


@pytest.fixture
def no_dynamo(monkeypatch):
    """Falla la prueba si el código llega a tocar DynamoDB."""
    monkeypatch.setattr(dynamo, "client", _ForbiddenClient())


@pytest.fixture
def no_sleep(monkeypatch):
    monkeypatch.setattr(dynamo.time, "sleep", lambda _seconds: None)
