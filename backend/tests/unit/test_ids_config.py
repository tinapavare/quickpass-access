import re
from datetime import UTC, datetime

import pytest

from shared import config, ids, validation

MOMENT = datetime(2026, 12, 18, 14, 0, 0, 7_999, tzinfo=UTC)


def test_ticket_id_cumple_el_contrato_y_no_se_repite():
    codes = {ids.new_ticket_id() for _ in range(2_000)}
    assert len(codes) == 2_000
    assert all(validation.ticket_id(code) == code for code in codes)


@pytest.mark.parametrize(
    ("name", "prefix"),
    [
        ("Clases de Cocina Doña Marta", "CLASES"),
        ("Ñandú Eventos", "NANDU"),
        ("Internacionalización", "INTERNACIO"),
        ("★★★", "TENANT"),
        ("ßeta", "SSETA"),
    ],
)
def test_org_id_cumple_el_patron_del_contrato(name, prefix):
    org_id = ids.new_org_id(name)
    assert org_id.startswith(f"ORG-{prefix}-")
    assert re.fullmatch(r"ORG-[A-Z0-9-]{4,32}", org_id)
    assert len(org_id.rsplit("-", 1)[1]) == 8


def test_operator_id():
    assert re.fullmatch(r"op-[0-9a-f]{8}", ids.new_operator_id("op"))


def test_lock_pk_es_estable_y_distingue_cada_campo():
    args = ("ORG-NAILS-CO", "CURSO-MANICURA-DIC", "S01", "laura.martinez@ejemplo.com")
    assert ids.lock_pk(*args) == (
        "ENR#cc6a853ae230fcc49f9efb444e3009a6775a4af59d152175b11e87efe91e9699"
    )
    variants = {ids.lock_pk(*args[:i], "X", *args[i + 1 :]) for i in range(4)}
    assert len(variants | {ids.lock_pk(*args)}) == 5


def test_marcas_de_tiempo_y_ttl():
    assert config.to_iso(MOMENT) == "2026-12-18T14:00:00.007Z"
    assert config.expires_at(MOMENT) == 1829138400
    assert config.expires_at(MOMENT) - int(MOMENT.timestamp()) == 31_536_000
    assert config.utc_now().tzinfo is UTC
