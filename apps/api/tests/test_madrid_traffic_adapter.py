from __future__ import annotations

import pytest

from nomecontroles_api.adapters.madrid_traffic import MadridTrafficAdapter, SOURCE_KEY, utm_to_wgs84


SAMPLE_XML = b"""<?xml version='1.0' encoding='UTF-8'?>
<pms>
  <fecha_hora>26/12/2026 09:55:02</fecha_hora>
  <pm>
    <idelem>3409</idelem>
    <descripcion>SEPULVEDA N-S (CEBREROS - C. FCO.J.JIMENEZ)</descripcion>
    <accesoAsociado>240102</accesoAsociado>
    <intensidad>240</intensidad>
    <ocupacion>3</ocupacion>
    <carga>11</carga>
    <nivelServicio>0</nivelServicio>
    <intensidadSat>3000</intensidadSat>
    <error>N</error>
    <subarea>170018</subarea>
    <st_x>436004,103195086</st_x>
    <st_y>4472588,47356732</st_y>
  </pm>
  <pm>
    <idelem>1001</idelem>
    <descripcion>(BUS)PRUEBA E-O (A-B)</descripcion>
    <accesoAsociado>0</accesoAsociado>
    <intensidad></intensidad>
    <ocupacion></ocupacion>
    <carga></carga>
    <nivelServicio></nivelServicio>
    <intensidadSat></intensidadSat>
    <error>S</error>
    <subarea>0000</subarea>
    <st_x>440272,754652446</st_x>
    <st_y>4466858,45465867</st_y>
  </pm>
</pms>
"""


def test_parse_valid_xml_and_fields():
    adapter = MadridTrafficAdapter(min_records=1)
    points = adapter.parse(SAMPLE_XML)
    assert len(points) == 2

    p = points[0]
    assert p.id == "madrid_pm:3409"
    assert p.sourceId == "3409"
    assert p.name.startswith("SEPULVEDA")
    assert p.direction == "N-S"
    assert p.pointType == "general"
    assert p.intensity == 240
    assert p.occupancy == 3.0
    assert p.load == 11
    assert p.serviceLevel == 0
    assert p.saturationIntensity == 3000
    assert p.error is False
    assert p.reliability == "reliable"
    assert p.subarea == "170018"
    assert p.accessId == "240102"
    assert p.originalX == pytest.approx(436004.103195086)
    assert p.originalY == pytest.approx(4472588.47356732)
    assert p.geometry is not None
    assert p.geometry.type == "Point"
    lon, lat = p.geometry.coordinates
    # Expected from EPSG:25830 conversion (Madrid / Carabanchel-Latina area)
    assert lat == pytest.approx(40.401447, abs=0.001)
    assert lon == pytest.approx(-3.754152, abs=0.001)
    assert p.feedTimestamp is not None
    assert p.feedTimestamp.year == 2026


def test_error_s_marks_unreliable_and_missing_values_not_zero():
    adapter = MadridTrafficAdapter(min_records=1)
    points = adapter.parse(SAMPLE_XML)
    p = points[1]
    assert p.error is True
    assert p.reliability == "unreliable"
    assert p.pointType == "bus"
    assert p.accessId is None  # accesoAsociado 0 normalized
    # missing values must remain None, never coerced to 0
    assert p.intensity is None
    assert p.occupancy is None
    assert p.load is None
    assert p.serviceLevel is None
    assert p.saturationIntensity is None


def test_rejects_empty_or_malformed_xml():
    adapter = MadridTrafficAdapter(min_records=1)
    with pytest.raises(ValueError):
        adapter.parse(b"")
    with pytest.raises(ValueError):
        adapter.parse(b"<pms><pm>broken")


def test_rejects_no_records():
    adapter = MadridTrafficAdapter(min_records=1)
    with pytest.raises(ValueError):
        adapter.parse(b"<?xml version='1.0'?><pms><fecha_hora>x</fecha_hora></pms>")


def test_rejects_invalid_coordinates_and_keeps_valid():
    xml = b"""<?xml version='1.0'?><pms><fecha_hora>26/12/2026 09:55:02</fecha_hora>
  <pm><idelem>1</idelem><descripcion>A</descripcion><intensidad>1</intensidad><ocupacion>1</ocupacion><carga>1</carga><nivelServicio>0</nivelServicio><intensidadSat>100</intensidadSat><error>N</error><subarea>1</subarea><st_x>99999999</st_x><st_y>1</st_y></pm>
  <pm><idelem>2</idelem><descripcion>B</descripcion><intensidad>1</intensidad><ocupacion>1</ocupacion><carga>1</carga><nivelServicio>0</nivelServicio><intensidadSat>100</intensidadSat><error>N</error><subarea>1</subarea><st_x>436004,1</st_x><st_y>4472588,4</st_y></pm>
</pms>"""
    adapter = MadridTrafficAdapter(min_records=1)
    points = adapter.parse(xml)
    assert [p.sourceId for p in points] == ["2"]


def test_deduplicates_source_id():
    xml = b"""<?xml version='1.0'?><pms><fecha_hora>26/12/2026 09:55:02</fecha_hora>
  <pm><idelem>1</idelem><descripcion>A</descripcion><intensidad>1</intensidad><ocupacion>1</ocupacion><carga>1</carga><nivelServicio>0</nivelServicio><intensidadSat>100</intensidadSat><error>N</error><subarea>1</subarea><st_x>436004,1</st_x><st_y>4472588,4</st_y></pm>
  <pm><idelem>1</idelem><descripcion>A2</descripcion><intensidad>2</intensidad><ocupacion>2</ocupacion><carga>2</carga><nivelServicio>1</nivelServicio><intensidadSat>100</intensidadSat><error>N</error><subarea>1</subarea><st_x>436004,1</st_x><st_y>4472588,4</st_y></pm>
</pms>"""
    adapter = MadridTrafficAdapter(min_records=1)
    points = adapter.parse(xml)
    assert len(points) == 1
    assert points[0].intensity == 1


def test_min_records_guard():
    adapter = MadridTrafficAdapter(min_records=10)
    with pytest.raises(ValueError, match="suspiciously small"):
        adapter.parse(SAMPLE_XML)


def test_utm_conversion_known_point():
    lat, lon = utm_to_wgs84(436004.103195086, 4472588.47356732, crs="EPSG:25830")
    assert lat == pytest.approx(40.401447, abs=0.001)
    assert lon == pytest.approx(-3.754152, abs=0.001)


def test_utm_conversion_rejects_bad_crs_or_range():
    with pytest.raises(ValueError):
        utm_to_wgs84(436004.0, 4472588.0, crs="EPSG:4326")
    with pytest.raises(ValueError):
        utm_to_wgs84(0.0, 0.0, crs="EPSG:25830")


def test_non_numeric_values_not_coerced_to_zero():
    xml = b"""<?xml version='1.0'?><pms><fecha_hora>26/12/2026 09:55:02</fecha_hora>
  <pm><idelem>9</idelem><descripcion>X</descripcion><intensidad>abc</intensidad><ocupacion>x</ocupacion><carga>-</carga><nivelServicio>NaN</nivelServicio><intensidadSat>?</intensidadSat><error>N</error><subarea>1</subarea><st_x>436004,1</st_x><st_y>4472588,4</st_y></pm>
</pms>"""
    adapter = MadridTrafficAdapter(min_records=1)
    points = adapter.parse(xml)
    p = points[0]
    assert p.intensity is None
    assert p.occupancy is None
    assert p.load is None
    assert p.serviceLevel is None
    assert p.saturationIntensity is None

def test_fetch_rejects_non_https_and_bad_host(monkeypatch):
    adapter = MadridTrafficAdapter(url="http://datos.madrid.es/egob/catalogo/202087-0-trafico-intensidad.xml")
    with pytest.raises(ValueError):
        adapter.fetch_xml()

    adapter = MadridTrafficAdapter(url="https://example.com/feed.xml")
    with pytest.raises(ValueError):
        adapter.fetch_xml()

    adapter = MadridTrafficAdapter(url="https://localhost/feed.xml")
    with pytest.raises(ValueError):
        adapter.fetch_xml()


def test_fetch_rejects_redirect_to_disallowed_host(monkeypatch):
    import httpx

    class FakeResp:
        is_redirect = True
        headers = {"location": "https://evil.example/internal"}
        def raise_for_status(self):
            return None
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False

    class FakeClient:
        def __init__(self, *a, **k):
            pass
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False
        def stream(self, *a, **k):
            return FakeResp()

    monkeypatch.setattr(httpx, "Client", FakeClient)
    adapter = MadridTrafficAdapter(url="https://datos.madrid.es/egob/catalogo/202087-0-trafico-intensidad.xml")
    with pytest.raises(ValueError):
        adapter.fetch_xml()


def test_fetch_rejects_oversize_body(monkeypatch):
    import httpx

    class FakeResp:
        is_redirect = False
        headers = {"content-length": "99999999"}
        def raise_for_status(self):
            return None
        def iter_bytes(self, chunk_size=65536):
            yield b"x" * 1024
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False

    class FakeClient:
        def __init__(self, *a, **k):
            pass
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False
        def stream(self, *a, **k):
            return FakeResp()

    monkeypatch.setattr(httpx, "Client", FakeClient)
    adapter = MadridTrafficAdapter(url="https://datos.madrid.es/egob/catalogo/202087-0-trafico-intensidad.xml", max_bytes=100)
    with pytest.raises(ValueError):
        adapter.fetch_xml()
