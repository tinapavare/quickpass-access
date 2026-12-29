"""Valida respuestas contra docs/openapi.yaml, sin aceptar campos que el contrato no declara."""

import copy
import re
from datetime import datetime
from functools import cache

import yaml
from jsonschema import Draft202012Validator, FormatChecker
from support import OPENAPI

# Sin un FormatChecker, jsonschema trata `format` como un comentario y acepta cualquier texto.
FORMATS = FormatChecker(formats=())


@FORMATS.checks("date-time", raises=ValueError)
def _is_utc_datetime(value) -> bool:
    """UTC ISO-8601 con milisegundos y `Z` (RN-08)."""
    if not isinstance(value, str):
        return True
    pattern = r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"
    return bool(re.fullmatch(pattern, value, re.ASCII) and datetime.fromisoformat(value))


@FORMATS.checks("email")
def _is_email(value) -> bool:
    return not isinstance(value, str) or bool(re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value))


@cache
def spec() -> dict:
    return yaml.safe_load(OPENAPI.read_text(encoding="utf-8"))


def _resolve(node):
    if isinstance(node, list):
        return [_resolve(v) for v in node]
    if not isinstance(node, dict):
        return node
    if "$ref" in node:
        target = spec()
        for part in node["$ref"].removeprefix("#/").split("/"):
            target = target[part]
        return _resolve(copy.deepcopy(target))
    node = {k: _resolve(v) for k, v in node.items() if k != "example"}
    # `nullable` es de OpenAPI 3.0. Con `enum`, null solo vale si está listado.
    if node.pop("nullable", False) and "type" in node:
        node["type"] = [node["type"], "null"]
    if "properties" in node and "additionalProperties" not in node:
        node["additionalProperties"] = False
    return node


def response_schema(path: str, method: str, status: int) -> dict:
    responses = spec()["paths"][path][method.lower()]["responses"]
    response = _resolve(responses[str(status)])
    return response["content"]["application/json"]["schema"]


CHECKED: set[tuple[str, str, int]] = set()  # Respuestas documentadas que ya se compararon


def operations() -> dict[tuple[str, str], dict]:
    """Las operaciones del contrato, por método y ruta."""
    return {
        (method.upper(), path): operation
        for path, methods in spec()["paths"].items()
        for method, operation in methods.items()
    }


def assert_matches(path: str, method: str, status: int, body: dict) -> None:
    schema = response_schema(path, method, status)
    errors = [
        e.message for e in Draft202012Validator(schema, format_checker=FORMATS).iter_errors(body)
    ]
    assert not errors, errors
    CHECKED.add((method.upper(), path, status))
