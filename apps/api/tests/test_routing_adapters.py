from __future__ import annotations

import httpx
import pytest

from nomecontroles_api.adapters.osrm import OSRMRouter
from nomecontroles_api.adapters.photon import PhotonGeocoder


def _ok_route_payload(distance=356700.0, duration=14460.0, coords=None):
    coords = coords if coords is not None else [[-3.7, 40.4], [-2.0, 40.0], [-0.37, 39.46]]
    return {
        "code": "Ok",
        "routes": [{"distance": distance, "duration": duration, "geometry": {"coordinates": coords, "type": "LineString"}}],
        "waypoints": [{}, {}],
    }


def _photon_payload(names=("Zaragoza", "Zaragoza MMS"), id_base=1000):
    import json

    features = [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [-0.88 + i * 0.01, 41.65]},
            "properties": {
                "name": name, "city": "Zaragoza", "state": "Aragón", "country": "España",
                "osm_type": "N", "osm_id": id_base + i, "osm_key": "place", "osm_value": "city",
            },
        }
        for i, name in enumerate(names)
    ]
    return json.dumps({"type": "FeatureCollection", "features": features}).encode("utf-8")


def test_photon_parse_sample():
    adapter = PhotonGeocoder(base_url="https://example.test")
    places = adapter.parse(_photon_payload())
    assert len(places) == 2
    assert places[0].name == "Zaragoza"
    assert places[0].detail == "Zaragoza, Aragón, España"
    assert places[0].kind == "locality"
    assert places[0].id == "osm:N:1000"
    assert places[0].source.name.startswith("Photon")


def test_photon_parse_skips_invalid_features():
    adapter = PhotonGeocoder(base_url="https://example.test")
    import json

    payload = json.dumps({"type": "FeatureCollection", "features": [{"type": "Feature"}, None, 42]}).encode()
    assert adapter.parse(payload) == []


def test_photon_parse_rejects_garbage():
    adapter = PhotonGeocoder(base_url="https://example.test")
    with pytest.raises(ValueError):
        adapter.parse(b"not json")
    with pytest.raises(ValueError):
        adapter.parse(b'{"features": {}}')


def test_photon_search_rejects_bad_input():
    adapter = PhotonGeocoder(base_url="https://example.test")
    with pytest.raises(ValueError):
        adapter.search("   ")
    with pytest.raises(ValueError):
        adapter.search("x" * 201)
    with pytest.raises(ValueError):
        PhotonGeocoder(base_url="ftp://example.test").search("Zaragoza")


def _in_bbox(lon: float, lat: float, bbox: tuple[float, float, float, float]) -> bool:
    min_lon, min_lat, max_lon, max_lat = bbox
    return min_lon <= lon <= max_lon and min_lat <= lat <= max_lat


def _covered(lon: float, lat: float) -> bool:
    from nomecontroles_api.adapters.photon import SPAIN_BBOXES

    return any(_in_bbox(lon, lat, box) for box in SPAIN_BBOXES)


def test_bias_boxes_cover_peninsula_balearics_and_canarias():
    # Reference city coordinates must fall inside at least one bias box.
    assert _covered(-3.70, 40.41)  # Madrid (peninsula)
    assert _covered(2.65, 39.57)  # Palma (Balearics)
    assert _covered(-15.44, 28.12)  # Las Palmas de Gran Canaria
    assert _covered(-16.25, 28.46)  # Santa Cruz de Tenerife
    # Outside Spain: not covered (no false claim of coverage).
    assert not _covered(-7.59, 33.57)  # Casablanca
    assert not _covered(2.35, 48.85)  # Paris


def test_search_merges_both_boxes_and_dedupes(monkeypatch):
    from nomecontroles_api.adapters.photon import PhotonGeocoder

    adapter = PhotonGeocoder(base_url="https://example.test")
    seen_bboxes: list[str] = []

    def fake_fetch(self, q, limit, bbox):
        seen_bboxes.append(",".join(str(v) for v in bbox))
        return _photon_payload(("Duplicada",))

    monkeypatch.setattr(PhotonGeocoder, "_fetch_box", fake_fetch)
    result = adapter.search("Duplicada", limit=5)
    # Both bias boxes queried; same place id deduped to one.
    assert len(seen_bboxes) == 2
    assert len(result.places) == 1
    assert result.places[0].name == "Duplicada"
    assert result.coverage == "complete"
    assert result.failed_zones == []


def test_second_box_queried_even_when_first_fills_quota(monkeypatch):
    from nomecontroles_api.adapters.photon import PhotonGeocoder

    adapter = PhotonGeocoder(base_url="https://example.test")
    calls: list[str] = []

    def fake_fetch(self, q, limit, bbox):
        tag = "pen" if bbox[0] == -9.5 else "can"
        calls.append(tag)
        base = 1000 if tag == "pen" else 2000
        return _photon_payload((f"Lugar-{tag}-1", f"Lugar-{tag}-2"), id_base=base)

    monkeypatch.setattr(PhotonGeocoder, "_fetch_box", fake_fetch)
    result = adapter.search("Lugar", limit=3)
    # The Canary box is consulted even though the peninsula box alone
    # would fill the quota; results are cut to the requested limit.
    assert calls == ["pen", "can"]
    assert [p.name for p in result.places] == ["Lugar-pen-1", "Lugar-pen-2", "Lugar-can-1"]
    assert result.coverage == "complete"



def test_search_fails_when_all_boxes_fail(monkeypatch):
    """Total provider failure (all zones) is a controlled error, not fake coverage."""
    from nomecontroles_api.adapters.photon import PhotonGeocoder

    adapter = PhotonGeocoder(base_url="https://example.test")

    def boom(self, q, limit, bbox):
        raise RuntimeError("down")

    monkeypatch.setattr(PhotonGeocoder, "_fetch_box", boom)
    with pytest.raises(RuntimeError):
        adapter.search("Zaragoza")


def test_first_box_fails_second_ok_returns_partial(monkeypatch):
    from nomecontroles_api.adapters.photon import PhotonGeocoder

    adapter = PhotonGeocoder(base_url="https://example.test")

    def flaky(self, q, limit, bbox):
        if bbox[0] == -9.5:
            raise RuntimeError("peninsula down")
        return _photon_payload(("Tenerife",))

    monkeypatch.setattr(PhotonGeocoder, "_fetch_box", flaky)
    result = adapter.search("Tenerife")
    assert [p.name for p in result.places] == ["Tenerife"]
    assert result.coverage == "partial"
    assert result.failed_zones == ["peninsula_baleares"]


def test_first_ok_second_fails_returns_partial(monkeypatch):
    from nomecontroles_api.adapters.photon import PhotonGeocoder

    adapter = PhotonGeocoder(base_url="https://example.test")

    def flaky(self, q, limit, bbox):
        if bbox[0] == -18.5:
            raise RuntimeError("canarias down")
        return _photon_payload(("Zaragoza",))

    monkeypatch.setattr(PhotonGeocoder, "_fetch_box", flaky)
    result = adapter.search("Zaragoza")
    assert [p.name for p in result.places] == ["Zaragoza"]
    assert result.coverage == "partial"
    assert result.failed_zones == ["canarias"]


def test_osrm_parse_sample():
    import json

    adapter = OSRMRouter(base_url="https://example.test")
    route = adapter.parse(json.dumps(_ok_route_payload()).encode(), waypoints=[[-3.7, 40.4], [-0.37, 39.46]])
    assert route.distanceM == 356700.0
    assert route.durationS == 14460.0
    assert route.geometry.type == "LineString"
    assert len(route.geometry.coordinates) == 3
    assert route.source.name.startswith("OSRM")


def test_osrm_parse_rejects_bad_payloads():
    import json

    adapter = OSRMRouter(base_url="https://example.test")
    wp = {"waypoints": [[0, 0], [1, 1]]}
    with pytest.raises(ValueError):
        adapter.parse(b"nope", **wp)
    with pytest.raises(ValueError):
        adapter.parse(json.dumps({"code": "NoRoute", "routes": []}).encode(), **wp)
    with pytest.raises(ValueError):
        adapter.parse(json.dumps({"code": "Ok", "routes": []}).encode(), **wp)
    bad = _ok_route_payload(distance=-5)
    with pytest.raises(ValueError):
        adapter.parse(json.dumps(bad).encode(), **wp)
    bad_geo = _ok_route_payload(coords=[[999, 999]])
    with pytest.raises(ValueError):
        adapter.parse(json.dumps(bad_geo).encode(), **wp)
    single = _ok_route_payload(coords=[[-3.7, 40.4]])
    with pytest.raises(ValueError):
        adapter.parse(json.dumps(single).encode(), **wp)


def test_osrm_route_rejects_bad_input():
    adapter = OSRMRouter(base_url="https://example.test")
    with pytest.raises(ValueError):
        adapter.route(0, 100, 1, 1)  # lat out of range
    with pytest.raises(ValueError):
        adapter.route(1, 1, 1, 1)  # identical points
    with pytest.raises(ValueError):
        OSRMRouter(base_url="ftp://example.test").route(0, 0, 1, 1)
