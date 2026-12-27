import json

import pytest
from botocore.exceptions import ClientError

from shared import log
from shared.errors import ApiError


def test_un_403_no_admite_datos_del_pase():
    with pytest.raises(ValueError):
        ApiError("FORBIDDEN_ORG", "x", ticket_status="registrado")


def test_un_409_solo_admite_los_campos_del_contrato():
    with pytest.raises(ValueError):
        ApiError("ALREADY_USED", "x", attendee_id="laura@ejemplo.com")


def test_log_descarta_campos_fuera_de_la_lista(capsys):
    log.emit("INFO", "x", org_id="ORG-NAILS-CO", attendee_id="a@b.co", password="Segura2026")
    record = json.loads(capsys.readouterr().out)
    assert record["org_id"] == "ORG-NAILS-CO"
    assert not {"attendee_id", "password"} & set(record)


def test_ticket_ref_no_revela_el_codigo():
    reference = log.ticket_ref("QP-9F4A-8C12")
    assert len(reference) == 8
    assert reference != log.ticket_ref("QP-4B7E-2D91")


def test_exception_fields_guarda_codigo_y_no_mensaje():
    error = ClientError({"Error": {"Code": "X", "Message": "laura@ejemplo.com"}}, "GetItem")
    assert log.exception_fields(error) == {"error_type": "ClientError", "aws_error_code": "X"}


def test_ubicacion_de_una_falla_en_una_libreria():
    try:
        json.loads("{")
    except ValueError as error:
        assert ":" in log.exception_fields(error)["location"]
