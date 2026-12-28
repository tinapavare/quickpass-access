import base64
import json
from types import SimpleNamespace

import pytest
from support import claims, make_event

from shared import auth
from shared.http import Request, Route, create_handler

CONTEXT = SimpleNamespace(aws_request_id="req-1")
ROUTE = ("POST", "/demo")


def call(handler, *, roles=auth.STAFF, event=None):
    event = event or make_event(*ROUTE, claims=claims())
    return create_handler({ROUTE: Route(handler, roles)})(event, CONTEXT)


def test_respuesta_proxy_sin_cors():
    response = call(lambda _r: (200, {"nombre": "Ñandú"}))
    assert response["statusCode"] == 200
    assert json.loads(response["body"]) == {"nombre": "Ñandú"}
    assert response["headers"]["Cache-Control"] == "no-store"
    assert not [h for h in response["headers"] if h.lower().startswith("access-control")]


def test_rbac_se_evalua_antes_de_la_logica():
    def never(_request):
        raise AssertionError("no debía ejecutarse")

    response = call(never, roles=frozenset({auth.ORGANIZER}))
    assert response["statusCode"] == 403
    assert call(never, event=make_event(*ROUTE))["statusCode"] == 401


def test_ruta_publica_no_exige_identidad():
    response = call(lambda r: (200, {"id": r.identity}), roles=None, event=make_event(*ROUTE))
    assert json.loads(response["body"]) == {"id": None}


def test_ruta_desconocida_responde_500():
    response = call(lambda _r: (200, {}), event=make_event("GET", "/otra", claims=claims()))
    assert json.loads(response["body"])["error_code"] == "INTERNAL_ERROR"


@pytest.mark.parametrize(
    "body", [None, "", "{", "[]", '"texto"', "123", "null", "[" * 100_000, "\ud800"]
)
def test_body_no_objeto_responde_400(body):
    event = make_event(*ROUTE, claims=claims(), body=body)
    response = call(lambda r: (200, r.json()), event=event)
    assert (response["statusCode"], json.loads(response["body"])["error_code"]) == (
        400,
        "INVALID_PAYLOAD",
    )


@pytest.mark.parametrize(("raw", "status"), [(b'{"a":1}', 200), (b"\xff\xfe", 400)])
def test_body_base64(raw, status):
    event = make_event(*ROUTE, claims=claims(), body=base64.b64encode(raw).decode())
    event["isBase64Encoded"] = True
    assert call(lambda r: (200, r.json()), event=event)["statusCode"] == status


def test_base64_corrupto_responde_400():
    event = make_event(*ROUTE, claims=claims(), body="@@@")
    event["isBase64Encoded"] = True
    assert call(lambda r: (200, r.json()), event=event)["statusCode"] == 400


def test_sin_contexto_cada_llamada_tiene_su_propio_request_id():
    handler = create_handler({ROUTE: Route(lambda r: (200, {"id": r.request_id}), None)})
    bodies = {handler(make_event(*ROUTE), None)["body"] for _ in range(2)}
    assert len(bodies) == 2


def test_query_y_path_ausentes():
    request = Request(make_event("GET", "/demo"), "r")
    assert request.query("session_id") is None
    assert request.path("ticket_id") is None


def test_error_inesperado_no_filtra_detalles(capsys):
    def fail(_request):
        raise RuntimeError("laura.martinez@ejemplo.com")

    response = call(fail)
    output = capsys.readouterr().out
    assert response["statusCode"] == 500
    assert "laura" not in response["body"] + output
    record = json.loads(output)
    assert record["error_type"] == "RuntimeError"
    assert record["location"].startswith("http.py:")
