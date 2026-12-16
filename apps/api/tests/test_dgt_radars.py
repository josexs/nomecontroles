from __future__ import annotations

from datetime import datetime, timezone

from nomecontroles_api.adapters.dgt_radars import (
    DGTRadarAdapter,
    PROVINCE_INE,
    SOURCE_KEY,
)


SAMPLE = open("tests/fixtures/dgt_radars_sample.xml", "rb").read()
OBSERVED = datetime(2026, 12, 13, 10, 0, tzinfo=timezone.utc)


def _adapter() -> DGTRadarAdapter:
    return DGTRadarAdapter(url="https://example.test/radares.xml")


def test_source_key():
    assert SOURCE_KEY == "dgt_radars_v1"


def test_parse_sample_radars():
    adapter = _adapter()
    controls = adapter.parse(SAMPLE, observed_at=OBSERVED)

    assert len(controls) == 2

    fixed = next(c for c in controls if c.kind == "fixed")
    assert fixed.sourceId == "GUID_CABINACINEMOMETRO_120001"
    assert fixed.id == "dgrad:GUID_CABINACINEMOMETRO_120001"
    assert fixed.road == "A-2"
    assert fixed.province == "Zaragoza"
    assert fixed.provinceIne == "50"
    assert fixed.kilometerPoint == 202.33
    assert fixed.kilometerPointEnd is None
    assert fixed.geometry is not None
    assert fixed.geometry.type == "Point"
    assert fixed.geometry.coordinates == [-1.94488, 41.30326]
    assert fixed.observedAt == OBSERVED
    assert fixed.feedPublicationTime is not None
    assert fixed.feedPublicationTime.year == 2025
    assert fixed.source.name.startswith("DGT")
    assert fixed.source.kind == "official"
    # The feed provides no speed limits: never invented.
    assert "speedLimitKmh" not in (fixed.raw or {})

    section = next(c for c in controls if c.kind == "section")
    assert section.sourceId == "GUID_CVM_161274"
    assert section.road == "Z-40"
    assert section.province == "Zaragoza"
    assert section.kilometerPoint == 26.6
    assert section.kilometerPointEnd == 29.7
    assert section.geometry is not None
    assert section.geometry.type == "LineString"
    assert section.geometry.coordinates == [[-0.915697, 41.6088], [-0.9496, 41.6192]]


def test_parse_skips_invalid_coordinates():
    adapter = _adapter()
    xml = SAMPLE.decode("utf-8").replace("<_0:latitude>41.30326</_0:latitude>", "<_0:latitude>999.0</_0:latitude>", 1)
    controls = adapter.parse(xml.encode("utf-8"), observed_at=OBSERVED)
    assert len(controls) == 1
    assert controls[0].kind == "section"


def test_parse_skips_unknown_device_sets():
    adapter = _adapter()
    xml = SAMPLE.decode("utf-8").replace(
        '<_0:value lang="es">CabinasCinemometro</_0:value>',
        '<_0:value lang="es">FutureDevices</_0:value>',
        1,
    )
    controls = adapter.parse(xml.encode("utf-8"), observed_at=OBSERVED)
    assert len(controls) == 1
    assert controls[0].kind == "section"


def test_parse_empty_feed_raises():
    adapter = _adapter()
    xml = b"""<?xml version='1.0' encoding='UTF-8'?>
    <d2LogicalModel xmlns='http://datex2.eu/schema/1_0/1_0'>
      <payloadPublication></payloadPublication>
    </d2LogicalModel>"""
    try:
        adapter.parse(xml, observed_at=OBSERVED)
    except ValueError:
        return
    raise AssertionError("expected ValueError for a feed without location sets")


def test_province_table_covers_all_ine_codes():
    # All mainland + island + autonomous-city INE codes must resolve (no None).
    for code in [f"{n:02d}" for n in range(1, 53)]:
        assert PROVINCE_INE.get(code), f"missing INE province {code}"
