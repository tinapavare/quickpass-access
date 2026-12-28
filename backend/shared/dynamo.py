"""Cliente DynamoDB de bajo nivel, conversión de ítems y manejo de conflictos."""

import random
import time
from collections.abc import Callable
from decimal import Decimal

import boto3
from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.config import Config
from botocore.exceptions import ClientError

# Se crea una sola vez por contenedor y se reutiliza entre invocaciones calientes.
client = boto3.client(
    "dynamodb",
    config=Config(
        connect_timeout=1,
        read_timeout=1.5,
        retries={"mode": "standard", "total_max_attempts": 2},
        tcp_keepalive=True,
    ),
)

CONFLICT_ATTEMPTS = 3

_serializer = TypeSerializer()
_deserializer = TypeDeserializer()


def to_item(values: dict) -> dict:
    """Convierte a atributos DynamoDB y omite los valores ausentes."""
    return {k: _serializer.serialize(v) for k, v in values.items() if v is not None}


def _plain(value):
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, list):
        return [_plain(v) for v in value]
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    return value


def from_item(attributes: dict | None) -> dict | None:
    """Convierte atributos DynamoDB a tipos que `json` puede serializar."""
    if not attributes:
        return None
    return {k: _plain(_deserializer.deserialize(v)) for k, v in attributes.items()}


def _projection(fields: tuple[str, ...] | None) -> dict:
    """Limita los atributos leídos. Todo nombre lleva alias: `status` es palabra reservada."""
    if not fields:
        return {}
    return {
        "ProjectionExpression": ", ".join(f"#{name}" for name in fields),
        "ExpressionAttributeNames": {f"#{name}": name for name in fields},
    }


def get_item(table: str, key: dict, fields: tuple[str, ...] | None = None) -> dict | None:
    """GetItem con lectura consistente. `fields` limita los atributos que se leen."""
    response = client.get_item(
        TableName=table, Key=to_item(key), ConsistentRead=True, **_projection(fields)
    )
    return from_item(response.get("Item"))


def query_all(table: str, condition: str, values: dict, fields=None, **options) -> list[dict]:
    """Query completa: sigue `LastEvaluatedKey` para nunca truncar un resultado de más de 1 MB."""
    items = []
    while True:
        response = client.query(
            TableName=table,
            KeyConditionExpression=condition,
            ExpressionAttributeValues=to_item(values),
            **_projection(fields),
            **options,
        )
        items.extend(from_item(item) for item in response["Items"])
        if "LastEvaluatedKey" not in response:
            return items
        options["ExclusiveStartKey"] = response["LastEvaluatedKey"]


def update_existing(table: str, key: dict, changes: dict) -> dict | None:
    """Actualiza un ítem y lo devuelve completo, o None si no existe.

    Sin la condición, UpdateItem crearía un ítem nuevo con solo los campos enviados.
    """
    names = {f"#{name}": name for name in (*key, *changes)}
    try:
        response = client.update_item(
            TableName=table,
            Key=to_item(key),
            UpdateExpression="SET " + ", ".join(f"#{name} = :{name}" for name in changes),
            ConditionExpression=" AND ".join(f"attribute_exists(#{name})" for name in key),
            ExpressionAttributeNames=names,
            ExpressionAttributeValues=to_item({f":{k}": v for k, v in changes.items()}),
            ReturnValues="ALL_NEW",
        )
    except ClientError as error:
        if error_code(error) != "ConditionalCheckFailedException":
            raise
        return None
    return from_item(response["Attributes"])


def error_code(error: ClientError) -> str:
    return error.response.get("Error", {}).get("Code", "")


def cancellation_codes(error: ClientError) -> list[str]:
    """Motivo de cada operación de una transacción cancelada, en el orden enviado."""
    return [r.get("Code", "None") for r in error.response.get("CancellationReasons", [])]


def cancellation_item(error: ClientError, index: int) -> dict | None:
    """Ítem que devolvió ALL_OLD para una operación de la transacción cancelada."""
    reasons = error.response.get("CancellationReasons", [])
    return from_item(reasons[index].get("Item")) if index < len(reasons) else None


def is_conflict(error: ClientError) -> bool:
    """Reconoce las dos formas en que DynamoDB informa un choque entre transacciones."""
    code = error_code(error)
    if code == "TransactionConflictException":
        return True
    if code != "TransactionCanceledException":
        return False
    reasons = cancellation_codes(error)
    return "TransactionConflict" in reasons and "ConditionalCheckFailed" not in reasons


def with_conflict_retry(operation: Callable[[], dict]) -> dict:
    """Reintenta solo los conflictos de transacción, que botocore no reintenta."""
    for attempt in range(1, CONFLICT_ATTEMPTS + 1):
        try:
            return operation()
        except ClientError as error:
            if attempt == CONFLICT_ATTEMPTS or not is_conflict(error):
                raise
            time.sleep(random.uniform(0.01, 0.04) * attempt)
    raise AssertionError("inalcanzable")  # pragma: no cover
