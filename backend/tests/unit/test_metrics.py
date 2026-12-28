import pytest

from lambdas.qp_course_summary import metrics


@pytest.mark.parametrize(
    ("checked_in", "active", "expected"),
    [
        (0, 0, 0.0),
        (0, 5, 0.0),
        (5, 5, 100.0),
        (1, 3, 33.3),
        (2, 3, 66.7),
        (1, 16, 6.3),
        (53, 59, 89.8),
    ],
)
def test_redondeo_igual_a_math_round(checked_in, active, expected):
    assert metrics.attendance_rate(checked_in, active) == expected


def test_orden_alfabetico_espanol():
    expected = ["Álvaro", "ana", "Ana", "Ána", "Ana María", "Anabel", "Nora", "Nzinga"]
    expected += ["Ñandú", "Oscar", "Pena", "Penz", "Peña", "Zoe"]
    assert sorted(reversed(expected), key=metrics.name_key) == expected


def test_una_enie_descompuesta_ordena_igual():
    assert metrics.name_key("N\u0303andú") == metrics.name_key("Ñandú")


def test_simbolos_y_numeros_antes_de_las_letras():
    names = ["Ana", "3M", "★ VIP", "-Ana", " Ana"]
    assert sorted(names, key=metrics.name_key) == [" Ana", "-Ana", "★ VIP", "3M", "Ana"]


def test_orden_natural_de_sesiones():
    expected = ["A_1", "A-1", "S1", "S2", "S10", "S10-B"]
    assert sorted(reversed(expected), key=metrics.session_key) == expected
