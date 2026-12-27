"""Valida respuestas contra docs/openapi.yaml, sin aceptar campos que el contrato no declara."""

import copy
from functools import cache

import yaml
from jsonschema import Draft202012Validator
from support import OPENAPI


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


def assert_matches(path: str, method: str, status: int, body: dict) -> None:
    schema = response_schema(path, method, status)
    errors = [e.message for e in Draft202012Validator(schema).iter_errors(body)]
    assert not errors, errors
