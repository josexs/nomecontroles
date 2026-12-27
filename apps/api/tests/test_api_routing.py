from __future__ import annotations

from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings


def make_app(**overrides):
    base = dict(
        APP_ENV="test",
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
        MONGODB_URI="",
        CORS_ORIGINS="http://localhost:3100",
    )
    base.update(overrides)
    return create_app(Settings(**base))


def test_geocode_validation():
    with TestClient(make_app()) as client:
        res = client.get("/api/v1/geocode", params={"q": ""})
        assert res.status_code == 422
        res = client.get("/api/v1/geocode", params={"q": "x" * 201})
        assert res.status_code == 422


def test_geocode_provider_error_is_sanitized_502(monkeypatch):
    from nomecontroles_api.adapters import photon as photon_module

    def boom(self, query, limit=5):
        raise RuntimeError("https://user:secret@example.test/api/?q=boom")

    monkeypatch.setattr(photon_module.PhotonGeocoder, "search", boom)
    with TestClient(make_app()) as client:
        res = client.get("/api/v1/geocode", params={"q": "Zaragoza"})
    assert res.status_code == 502
    body = res.json()
    assert body["error"]["code"] == "http_error"
    # No provider internals (URL, credentials) leak into the response.
    assert "secret" not in res.text
    assert "example.test" not in res.text


def test_geocode_success_shape(monkeypatch):
    from nomecontroles_api.adapters import photon as photon_module
    from nomecontroles_api.adapters.photon import GeocodeSearchResult
    from nomecontroles_api.domain.models import Place, SourceRef

    def fake_search(self, query, limit=5):
        return GeocodeSearchResult(
            places=[
                Place(
                    id="osm:N:1", name="Zaragoza", detail="Zaragoza, Aragón, España",
                    lat=41.65, lon=-0.88, kind="locality",
                    source=SourceRef(name="Photon", kind="demo"),
                )
            ],
            coverage="complete",
            failed_zones=[],
        )

    monkeypatch.setattr(photon_module.PhotonGeocoder, "search", fake_search)
    with TestClient(make_app()) as client:
        res = client.get("/api/v1/geocode", params={"q": "Zaragoza"})
    assert res.status_code == 200
    body = res.json()
    item = body["data"][0]
    assert item["name"] == "Zaragoza"
    assert item["lat"] == 41.65
    assert item["kind"] == "locality"
    # Third-party providers are never labeled official traffic sources.
    assert item["source"]["kind"] == "demo"
    assert body["meta"]["coverage"] == "complete"
    assert body["meta"].get("failedZones") is None


def test_routes_validation():
    with TestClient(make_app()) as client:
        res = client.get("/api/v1/routes", params={"from_lon": 0, "from_lat": 99, "to_lon": 1, "to_lat": 1})
        assert res.status_code == 422
        res = client.get("/api/v1/routes", params={"from_lon": 1, "from_lat": 1, "to_lon": 1, "to_lat": 1})
        assert res.status_code == 400


def test_routes_provider_error_is_sanitized_502(monkeypatch):
    from nomecontroles_api.adapters import osrm as osrm_module

    def boom(self, *args):
        raise RuntimeError("https://token@example.test/route")

    monkeypatch.setattr(osrm_module.OSRMRouter, "route", boom)
    with TestClient(make_app()) as client:
        res = client.get("/api/v1/routes", params={"from_lon": -3.7, "from_lat": 40.4, "to_lon": -0.37, "to_lat": 39.46})
    assert res.status_code == 502
    assert "token" not in res.text
    assert "example.test" not in res.text


def test_geocode_partial_coverage_shape(monkeypatch):
    from nomecontroles_api.adapters import photon as photon_module
    from nomecontroles_api.adapters.photon import GeocodeSearchResult
    from nomecontroles_api.domain.models import Place, SourceRef

    def fake_search(self, query, limit=5):
        return GeocodeSearchResult(
            places=[
                Place(
                    id="osm:N:1", name="Zaragoza", detail="Zaragoza, Aragón, España",
                    lat=41.65, lon=-0.88, kind="locality",
                    source=SourceRef(name="Photon", kind="demo"),
                )
            ],
            coverage="partial",
            failed_zones=["canarias"],
        )

    monkeypatch.setattr(photon_module.PhotonGeocoder, "search", fake_search)
    with TestClient(make_app()) as client:
        res = client.get("/api/v1/geocode", params={"q": "Zaragoza"})
    assert res.status_code == 200
    body = res.json()
    assert body["meta"]["coverage"] == "partial"
    assert body["meta"]["failedZones"] == ["canarias"]
    assert body["data"][0]["name"] == "Zaragoza"


def test_geocode_empty_legitimate_response(monkeypatch):
    from nomecontroles_api.adapters import photon as photon_module
    from nomecontroles_api.adapters.photon import GeocodeSearchResult

    def fake_search(self, query, limit=5):
        return GeocodeSearchResult(places=[], coverage="complete", failed_zones=[])

    monkeypatch.setattr(photon_module.PhotonGeocoder, "search", fake_search)
    with TestClient(make_app()) as client:
        res = client.get("/api/v1/geocode", params={"q": "asdfghjklqwerty"})
    assert res.status_code == 200
    body = res.json()
    assert body["data"] == []
    assert body["meta"]["coverage"] == "complete"


def test_routes_success_shape(monkeypatch):
    from nomecontroles_api.adapters import osrm as osrm_module
    from nomecontroles_api.domain.models import GeoJSONGeometry, RoutePath, SourceRef

    def fake_route(self, *args):
        return RoutePath(
            distanceM=1000.0, durationS=120.0,
            geometry=GeoJSONGeometry(type="LineString", coordinates=[[0, 0], [1, 1]]),
            waypoints=[[0, 0], [1, 1]],
            source=SourceRef(name="OSRM", kind="demo"),
        )

    monkeypatch.setattr(osrm_module.OSRMRouter, "route", fake_route)
    with TestClient(make_app()) as client:
        res = client.get("/api/v1/routes", params={"from_lon": 0, "from_lat": 0, "to_lon": 1, "to_lat": 1})
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["distanceM"] == 1000.0
    assert body["geometry"]["type"] == "LineString"
    assert body["source"]["kind"] == "demo"
