from __future__ import annotations

from datetime import datetime, timezone

from nomecontroles_api.adapters.dgt_cameras import DGTCameraAdapter, DGT_IMAGE_HOST, _image_url


SAMPLE = open("tests/fixtures/dgt_cameras_sample.xml", "rb").read()
OBSERVED = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)


def _adapter() -> DGTCameraAdapter:
    return DGTCameraAdapter(url="https://example.test/camaras.xml")


def test_parse_sample_cameras():
    adapter = _adapter()
    cameras = adapter.parse(SAMPLE, observed_at=OBSERVED)

    assert len(cameras) == 3

    first = cameras[0]
    assert first.sourceId == "176130"
    assert first.id == "dgtcam:176130"
    assert first.road == "A-62"
    assert first.province == "BURGOS"
    assert first.kilometerPoint == 25.3
    assert first.direction == "negative"
    assert first.status == "unknown"
    assert first.geometry is not None
    assert first.geometry.type == "Point"
    assert first.geometry.coordinates == [-3.9403, 42.2624]
    assert first.observedAt == OBSERVED
    assert first.source.name.startswith("DGT")
    assert first.source.kind == "official"

    # Feed image URLs are exposed as plain hotlink metadata (never proxied).
    for cam in cameras:
        assert cam.imageUrl and cam.imageUrl.startswith("https://etraffic.dgt.es/")
        assert "imageUrl" not in (cam.raw or {})


def test_parse_skips_invalid_coordinates():
    adapter = _adapter()
    xml = SAMPLE.decode("utf-8").replace(
        "<loc:latitude>42.2624</loc:latitude>", "<loc:latitude>999.0</loc:latitude>", 1
    )
    cameras = adapter.parse(xml.encode("utf-8"), observed_at=OBSERVED)
    # One device skipped, the other two parsed.
    assert len(cameras) == 2
    assert {c.sourceId for c in cameras} == {"176131", "167979"}


def test_parse_skips_non_camera_devices():
    adapter = _adapter()
    xml = SAMPLE.decode("utf-8").replace(
        "<ns2:typeOfDevice>camera</ns2:typeOfDevice>",
        "<ns2:typeOfDevice>trafficLight</ns2:typeOfDevice>",
        1,
    )
    cameras = adapter.parse(xml.encode("utf-8"), observed_at=OBSERVED)
    assert len(cameras) == 2


def test_parse_dedupes_repeated_device_ids():
    adapter = _adapter()
    xml = SAMPLE.decode("utf-8")
    first_block_end = xml.index("</ns2:device>") + len("</ns2:device>")
    first_block = xml[xml.index("<ns2:device") : first_block_end]
    doubled = xml.replace("</d2:payload>", first_block + "\n</d2:payload>")
    cameras = adapter.parse(doubled.encode("utf-8"), observed_at=OBSERVED)
    assert len(cameras) == 3
    assert len({c.sourceId for c in cameras}) == 3


def test_parse_empty_feed_raises():
    adapter = _adapter()
    xml = b"""<?xml version='1.0' encoding='UTF-8'?>
    <d2:payload xmlns:d2='http://levelC/schema/3/d2Payload' xmlns:ns2='http://levelC/schema/3/faultAndStatus' xmlns:com='http://levelC/schema/3/common' xmlns:loc='http://levelC/schema/3/locationReferencing' xmlns:lse='http://levelC/schema/3/locationReferencingSpanishExtension' xmlns:fse='http://levelC/schema/3/faultAndStatusSpanishExtension' xmlns:xsi='http://www.w3.org/2001/XMLSchema-instance' xsi:type='ns2:DevicePublication'>
    </d2:payload>"""
    import pytest

    with pytest.raises(ValueError):
        adapter.parse(xml, observed_at=OBSERVED)


def test_parse_malformed_xml_raises():
    adapter = _adapter()
    import pytest

    with pytest.raises(ValueError):
        adapter.parse(b"<not-xml", observed_at=OBSERVED)


def test_parse_missing_device_url_gives_none():
    adapter = _adapter()
    xml = SAMPLE.decode("utf-8").replace(
        "<fse:deviceUrl>https://etraffic.dgt.es/camarasEtraffic/176130.jpg</fse:deviceUrl>",
        "",
        1,
    )
    cameras = adapter.parse(xml.encode("utf-8"), observed_at=OBSERVED)
    by_id = {c.sourceId: c for c in cameras}
    assert by_id["176130"].imageUrl is None
    assert by_id["176131"].imageUrl == "https://etraffic.dgt.es/camarasEtraffic/176131.jpg"


def test_parse_rejects_non_http_device_url():
    adapter = _adapter()
    xml = SAMPLE.decode("utf-8").replace(
        "https://etraffic.dgt.es/camarasEtraffic/176130.jpg",
        "ftp://etraffic.dgt.es/camarasEtraffic/176130.jpg",
        1,
    )
    cameras = adapter.parse(xml.encode("utf-8"), observed_at=OBSERVED)
    by_id = {c.sourceId: c for c in cameras}
    assert by_id["176130"].imageUrl is None
    # The device itself is still kept (only the bad URL is dropped).
    assert len(cameras) == 3


def test_parse_rejects_device_url_with_credentials():
    adapter = _adapter()
    xml = SAMPLE.decode("utf-8").replace(
        "https://etraffic.dgt.es/camarasEtraffic/176130.jpg",
        "https://user:pass@etraffic.dgt.es/camarasEtraffic/176130.jpg",
        1,
    )
    cameras = adapter.parse(xml.encode("utf-8"), observed_at=OBSERVED)
    by_id = {c.sourceId: c for c in cameras}
    assert by_id["176130"].imageUrl is None


def test_image_url_allows_verified_dgt_host():
    assert DGT_IMAGE_HOST == "etraffic.dgt.es"
    url = f"https://{DGT_IMAGE_HOST}/camarasEtraffic/176130.jpg"
    assert _image_url(url) == url


def test_image_url_rejects_external_domain():
    assert _image_url("https://example.com/cam.jpg") is None
    assert _image_url("https://etraffic.dgt.es.evil.com/cam.jpg") is None


def test_image_url_rejects_unauthorized_subdomain():
    assert _image_url("https://cdn.etraffic.dgt.es/cam.jpg") is None


def test_image_url_rejects_plain_http():
    assert _image_url("http://etraffic.dgt.es/cam.jpg") is None


def test_image_url_rejects_unexpected_port():
    assert _image_url("https://etraffic.dgt.es:8443/cam.jpg") is None
    assert _image_url("https://etraffic.dgt.es:443/cam.jpg") is None


def test_image_url_rejects_malformed():
    assert _image_url("not a url") is None
    assert _image_url("https://") is None
    assert _image_url("https:///cam.jpg") is None


def test_image_url_rejects_missing():
    assert _image_url(None) is None
    assert _image_url("") is None
    assert _image_url("   ") is None
