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


def _photon_payload(names=("Zaragoza", "Zaragoza MMS")):
    import json

    features = [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [-0.88 + i * 0.01, 41.65]},
            "properties": {
                "name": name, "city": "Zaragoza", "state": "Aragón", "country": "España",
                "osm_type": "N", "osm_id": 1000 + i, "osm_key": "place", "osm_value": "city",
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
