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


# --- Fase 22: allowlist informo.madrid.es + SSRF regressions ----------

class _SeqResp:
    def __init__(self, *, redirect_to=None, body=b"", headers=None, iter_error=None):
        self.is_redirect = redirect_to is not None
        self.headers = {"location": redirect_to} if redirect_to else (headers or {})
        self._body = body
        self._iter_error = iter_error

    def raise_for_status(self):
        return None

    def iter_bytes(self, chunk_size=65536):
        if self._iter_error is not None:
            raise self._iter_error
        yield self._body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _seq_client(monkeypatch, responses):
    import httpx

    queue = list(responses)

    class FakeClient:
        def __init__(self, *a, **k):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def stream(self, *a, **k):
            return queue.pop(0)

    monkeypatch.setattr(httpx, "Client", FakeClient)


def test_fetch_follows_legit_redirect_datos_to_informo_final_200(monkeypatch):
    _seq_client(monkeypatch, [
        _SeqResp(redirect_to="https://datos.madrid.es/dataset/202087-0-trafico-intensidad/resource/202087-0-trafico-intensidad/download/202087-0-trafico-intensidad"),
        _SeqResp(redirect_to="https://informo.madrid.es/informo/tmadrid/pm.xml"),
        _SeqResp(body=SAMPLE_XML),
    ])
    adapter = MadridTrafficAdapter(
        url="https://datos.madrid.es/egob/catalogo/202087-0-trafico-intensidad.xml",
        min_records=1,
    )
    payload = adapter.fetch_xml()
    assert payload == SAMPLE_XML
    points = adapter.parse(payload)
    assert len(points) == 2


def test_fetch_allows_direct_informo_url(monkeypatch):
    _seq_client(monkeypatch, [_SeqResp(body=SAMPLE_XML)])
    adapter = MadridTrafficAdapter(url="https://informo.madrid.es/informo/tmadrid/pm.xml", min_records=1)
    assert adapter.fetch_xml() == SAMPLE_XML


def test_fetch_rejects_redirect_to_http(monkeypatch):
    _seq_client(monkeypatch, [_SeqResp(redirect_to="http://informo.madrid.es/informo/tmadrid/pm.xml")])
    adapter = MadridTrafficAdapter(url="https://datos.madrid.es/egob/catalogo/202087-0-trafico-intensidad.xml")
    with pytest.raises(ValueError):
        adapter.fetch_xml()


def test_fetch_rejects_private_loopback_and_lookalike_hosts():
    for url in (
        "https://127.0.0.1/feed.xml",
        "https://192.168.1.1/feed.xml",
        "https://10.0.0.5/feed.xml",
        "https://[::1]/feed.xml",
        "https://datos.madrid.es.evil.example/feed.xml",
        "https://sub.datos.madrid.es/feed.xml",
        "https://informo.madrid.es.evil.example/feed.xml",
        "https://datos.madrid.es:8443/feed.xml",
        "https://user:pass@datos.madrid.es/feed.xml",
    ):
        adapter = MadridTrafficAdapter(url=url)
        with pytest.raises(ValueError):
            adapter.fetch_xml()


def test_fetch_rejects_too_many_redirects(monkeypatch):
    hop = "https://datos.madrid.es/dataset/202087-0-trafico-intensidad/resource/202087-0-trafico-intensidad/download/202087-0-trafico-intensidad"
    _seq_client(monkeypatch, [_SeqResp(redirect_to=hop) for _ in range(6)])
    adapter = MadridTrafficAdapter(url="https://datos.madrid.es/egob/catalogo/202087-0-trafico-intensidad.xml")
    with pytest.raises(ValueError, match="Too many redirects"):
        adapter.fetch_xml()


def test_fetch_timeout_propagates_without_retry(monkeypatch):
    _seq_client(monkeypatch, [_SeqResp(body=b"", iter_error=TimeoutError("read timed out"))])
    adapter = MadridTrafficAdapter(url="https://informo.madrid.es/informo/tmadrid/pm.xml")
    with pytest.raises(TimeoutError):
        adapter.fetch_xml()


def test_fetch_then_parse_invalid_xml_after_redirect(monkeypatch):
    _seq_client(monkeypatch, [
        _SeqResp(redirect_to="https://informo.madrid.es/informo/tmadrid/pm.xml"),
        _SeqResp(body=b"<pms><pm>broken"),
    ])
    adapter = MadridTrafficAdapter(
        url="https://datos.madrid.es/egob/catalogo/202087-0-trafico-intensidad.xml",
        min_records=1,
    )
    with pytest.raises(ValueError):
        adapter.fetch_and_parse()


def test_madrid_timeout_default_is_60():
    from nomecontroles_api.core.config import Settings

    settings = Settings(_env_file=None)
    assert settings.madrid_traffic_timeout_seconds == 60.0
    assert MadridTrafficAdapter().timeout_seconds == 60.0


# --- Fase 23.1: timeout bounds 5..120s --------------------------------

def test_adapter_timeout_accepts_valid_bounds():
    for value, expected in [(5, 5.0), (5.0, 5.0), (60, 60.0), (60.0, 60.0), (120, 120.0), (120.0, 120.0)]:
        adapter = MadridTrafficAdapter(timeout_seconds=value)
        assert adapter.timeout_seconds == expected
        assert isinstance(adapter.timeout_seconds, float)


def test_adapter_timeout_rejects_out_of_range_and_invalid():
    for value in (-1, -0.5, 0, 0.0, 4, 4.9, 120.1, 121, 1000, float("inf"), float("-inf"), float("nan")):
        with pytest.raises(ValueError):
            MadridTrafficAdapter(timeout_seconds=value)
    for value in ("60", None, True, False, object()):
        with pytest.raises(ValueError):
            MadridTrafficAdapter(timeout_seconds=value)


def test_settings_timeout_bounds():
    from pydantic import ValidationError

    from nomecontroles_api.core.config import Settings

    for good in (5, 5.0, 60.0, 120):
        settings = Settings(_env_file=None, MADRID_TRAFFIC_TIMEOUT_SECONDS=good)
        assert settings.madrid_traffic_timeout_seconds == float(good)
    # default intacto
    assert Settings(_env_file=None).madrid_traffic_timeout_seconds == 60.0
    for bad in (-1, 0, 4, 4.9, 120.1, 121, 1000):
        with pytest.raises(ValidationError):
            Settings(_env_file=None, MADRID_TRAFFIC_TIMEOUT_SECONDS=bad)


def test_effective_timeout_reaches_httpx_client(monkeypatch):
    import httpx

    captured = {}

    class FakeResp:
        is_redirect = False
        headers = {}

        def raise_for_status(self):
            return None

        def iter_bytes(self, chunk_size=65536):
            yield SAMPLE_XML

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    class CapturingClient:
        def __init__(self, *args, **kwargs):
            captured.update(kwargs)

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def stream(self, *a, **k):
            return FakeResp()

    monkeypatch.setattr(httpx, "Client", CapturingClient)
    adapter = MadridTrafficAdapter(
        url="https://informo.madrid.es/informo/tmadrid/pm.xml", timeout_seconds=42.5
    )
    assert adapter.fetch_xml() == SAMPLE_XML
    assert captured.get("timeout") == 42.5
