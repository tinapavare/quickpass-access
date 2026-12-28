import pytest

from shared import validation
from shared.errors import ApiError


@pytest.mark.parametrize("value", ["QP-9F4A-8C12", "qp-9f4a-8c12", "  QP-9F4A-8C12  "])
def test_ticket_id_se_normaliza(value):
    assert validation.ticket_id(value) == "QP-9F4A-8C12"


@pytest.mark.parametrize(
    "value",
    [
        None,
        "",
        123,
        ["QP-9F4A-8C12"],
        "QP-9F4A-8C1",
        "QP-9F4A-8C12X",
        "QP-9F4A-8C12\n",
        "QP-ILOU-8C12",
        "QP-9F4A-8C1٣",
        "QP-ſF4A-8C12",
        "ENR#" + "a" * 64,
        "enr#abc",
        "QP%2D9F4A-8C12",
    ],
)
def test_ticket_id_invalido(value):
    with pytest.raises(ApiError) as error:
        validation.ticket_id(value)
    assert (error.value.status, error.value.error_code) == (400, "INVALID_PAYLOAD")


@pytest.mark.parametrize(
    "value",
    [None, "", "A", "A" * 65, "#PROFILE", "%23PROFILE", "#OPERATOR#op-1", "CURSO 1", "CURSO\n"],
)
def test_course_id_rechaza_claves_reservadas_y_formatos_invalidos(value):
    with pytest.raises(ApiError):
        validation.course_id(value)


def test_codigos_en_mayusculas():
    assert validation.course_id("taller-01") == "TALLER-01"
    assert validation.session_id("s01") == "S01"


@pytest.mark.parametrize("value", ["ſ01", "", "S 1", "S" * 33, 1, None])
def test_session_id_invalida(value):
    with pytest.raises(ApiError):
        validation.session_id(value)


def test_scan_id_es_opcional():
    assert validation.scan_id({}) == ""
    assert validation.scan_id({"scan_id": " scan-1 "}) == "scan-1"


@pytest.mark.parametrize("value", [None, 5, "x" * 65, "a\nb", "\ud800"])
def test_scan_id_invalido(value):
    with pytest.raises(ApiError):
        validation.scan_id({"scan_id": value})


def test_text_quita_espacios_y_respeta_los_limites():
    assert validation.text("  Doña Marta ", 3, 10, "límite") == "Doña Marta"
    for value in ("ab", " ab ", "x" * 11, 5, None):
        with pytest.raises(ApiError) as error:
            validation.text(value, 3, 10, "límite")
        assert error.value.message == "límite"


@pytest.mark.parametrize(
    "value", ["Laura\tMartínez", "Laura\nMartínez", "Laura\x00", "Laura\ud800"]
)
def test_text_explica_los_caracteres_no_permitidos(value):
    with pytest.raises(ApiError) as error:
        validation.text(value, 2, 120, "límite")
    assert "caracteres no permitidos" in error.value.message


def test_attendee_id_en_minusculas():
    assert validation.attendee_id(" Laura@Ejemplo.COM ") == "laura@ejemplo.com"


@pytest.mark.parametrize("value", [False, None, "true", 1, [True]])
def test_privacy_accepted_exige_el_booleano(value):
    validation.privacy_accepted(True)
    with pytest.raises(ApiError):
        validation.privacy_accepted(value)


def test_sessions_sin_repetidas_y_en_orden():
    assert validation.sessions(["s02", "S01", "S02"]) == ["S02", "S01"]
    assert len(validation.sessions([f"S{i}" for i in range(30)])) == 30


@pytest.mark.parametrize("value", [None, [], "S01", [""], [1], [f"S{i}" for i in range(31)]])
def test_sessions_invalidas(value):
    with pytest.raises(ApiError):
        validation.sessions(value)
