import json

import pytest
from botocore.exceptions import ClientError

from shared import dynamo, projections


def error(code, *reasons):
    response = {"Error": {"Code": code}}
    if reasons:
        response["CancellationReasons"] = [{"Code": r} for r in reasons]
    return ClientError(response, "Operacion")


def test_ida_y_vuelta_serializable_en_json():
    values = {"n": 1829138400, "l": ["S01", 2], "m": {"x": 1}, "s": "ñ", "b": True}
    item = dynamo.to_item({**values, "vacio": None})
    assert "vacio" not in item
    assert json.loads(json.dumps(dynamo.from_item(item))) == values
    assert dynamo.from_item({"d": {"N": "1.5"}}) == {"d": 1.5}
    assert dynamo.from_item(None) is None


@pytest.mark.parametrize(
    ("err", "expected"),
    [
        (error("TransactionConflictException"), True),
        (error("TransactionCanceledException", "None", "TransactionConflict"), True),
        (
            error("TransactionCanceledException", "ConditionalCheckFailed", "TransactionConflict"),
            False,
        ),
        (error("TransactionCanceledException", "ConditionalCheckFailed"), False),
        (error("ConditionalCheckFailedException"), False),
    ],
)
def test_reconoce_las_dos_formas_de_conflicto(err, expected):
    assert dynamo.is_conflict(err) is expected


@pytest.mark.parametrize(("failures", "calls"), [(1, 2), (2, 3), (9, 3)])
def test_reintento_acotado(no_sleep, failures, calls):
    made = []

    def operation():
        made.append(1)
        if len(made) <= failures:
            raise error("TransactionConflictException")
        return {"ok": True}

    if failures >= dynamo.CONFLICT_ATTEMPTS:
        with pytest.raises(ClientError):
            dynamo.with_conflict_retry(operation)
    else:
        assert dynamo.with_conflict_retry(operation) == {"ok": True}
    assert len(made) == calls


def test_otro_error_no_se_reintenta(no_sleep):
    made = []

    def operation():
        made.append(1)
        raise error("ValidationException")

    with pytest.raises(ClientError):
        dynamo.with_conflict_retry(operation)
    assert len(made) == 1


def test_configuracion_del_cliente():
    config = dynamo.client.meta.config
    assert (config.connect_timeout, config.read_timeout) == (1, 1.5)
    assert config.retries["total_max_attempts"] == 2


def test_las_proyecciones_ocultan_los_atributos_internos():
    internal = {"lock_pk", "scan_id", "org_course_pk", "expires_at", "privacy_accepted_at"}
    item = {**dict.fromkeys(internal, "x"), "attendee_id": "a@b.co", "org_id": "ORG-NAILS-CO"}
    assert not internal & set(projections.ticket(item))
    assert "attendee_id" in projections.ticket(item)
    assert "attendee_id" not in projections.validated_ticket(item)
    assert not {"attendee_id", "org_id", "operator_id"} & set(projections.public_ticket(item))
