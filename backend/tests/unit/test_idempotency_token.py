"""El SDK protege las transacciones ante una respuesta perdida, sin tokens manuales."""

import json

import botocore.endpoint
import pytest
from botocore.awsrequest import AWSResponse

from shared import dynamo


class _Raw:
    def __init__(self, content):
        self._content = content

    def stream(self, **_kwargs):
        yield self._content


@pytest.fixture
def lost_response(monkeypatch):
    """Responde 500 al primer envío y 200 al siguiente. Devuelve los tokens recibidos."""
    monkeypatch.setattr(botocore.endpoint.time, "sleep", lambda _seconds: None)
    tokens = []

    def reply(request, **_kwargs):
        tokens.append(json.loads(request.body)["ClientRequestToken"])
        status = 500 if len(tokens) == 1 else 200
        return AWSResponse(request.url, status, {}, _Raw(b"{}"))

    event = "before-send.dynamodb.TransactWriteItems"
    dynamo.client.meta.events.register_first(event, reply)
    yield tokens
    dynamo.client.meta.events.unregister(event, reply)


def test_el_reintento_conserva_el_token_y_otra_llamada_usa_uno_nuevo(lost_response):
    operation = {
        "TransactItems": [
            {"Delete": {"TableName": "t", "Key": dynamo.to_item({"ticket_id": "QP-9F4A-8C12"})}}
        ]
    }
    dynamo.client.transact_write_items(**operation)
    first, retry = lost_response
    assert first
    assert first == retry

    dynamo.client.transact_write_items(**operation)
    assert lost_response[2] != first
