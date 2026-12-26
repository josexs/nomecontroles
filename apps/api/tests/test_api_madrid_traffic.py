from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import GeoJSONGeometry, SourceRef, TrafficPoint


def _make_settings() -> Settings:
    return Settings(
        _env_file=None,
        APP_ENV="development",
        MONGODB_URI="",
        MADRID_TRAFFIC_ENABLED=False,
        MADRID_TRAFFIC_POLL_INTERVAL_SECONDS=0,
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
    )


def _point(pid: str, lon: float, lat: float, level: int = 0, err: bool = False) -> TrafficPoint:
    now = datetime(2026, 12, 26, 10, 0, tzinfo=timezone.utc)
    return TrafficPoint(
        id=f"madrid_pm:{pid}",
        sourceId=pid,
        name=f"PM {pid}",
        pointType="general",
        intensity=100,
        occupancy=10.0,
        load=20,
        serviceLevel=level,
        saturationIntensity=1000,
        error=err,
        reliability="unreliable" if err else "reliable",
        geometry=GeoJSONGeometry(type="Point", coordinates=[lon, lat]),
        source=SourceRef(name="Ayuntamiento de Madrid (tráfico intensidad)", kind="official", url="https://datos.madrid.es"),
        observedAt=now,
        feedTimestamp=now,
        freshness="live",
    )


def test_list_traffic_points_empty():
    app = create_app(_make_settings())
    with TestClient(app) as client:
        r = client.get("/api/v1/traffic/points")
        assert r.status_code == 200
        body = r.json()
        assert body["data"] == []
        assert body["meta"]["total"] == 0


def test_traffic_points_pagination_bbox_and_filters():
    app = create_app(_make_settings())
    with TestClient(app) as client:
        repo = client.app.state.services.traffic_point_repo
        repo.upsert_traffic_points("madrid_traffic_intensity", [
            _point("1", -3.70, 40.40, level=0, err=False),
            _point("2", -3.71, 40.41, level=3, err=False),
            _point("3", -3.90, 40.80, level=1, err=True),  # outside bbox
        ])

        r = client.get("/api/v1/traffic/points", params={"bbox": "-3.75,40.39,-3.68,40.42", "limit": 10})
        assert r.status_code == 200
        body = r.json()
        assert body["meta"]["total"] == 2
        ids = {p["sourceId"] for p in body["data"]}
        assert ids == {"1", "2"}

        r = client.get("/api/v1/traffic/points", params={"service_level": 3})
        assert r.status_code == 200
        assert [p["sourceId"] for p in r.json()["data"]] == ["2"]

        r = client.get("/api/v1/traffic/points", params={"reliability": "unreliable"})
        assert r.status_code == 200
        assert [p["sourceId"] for p in r.json()["data"]] == ["3"]


def test_get_traffic_point_by_id_and_404():
    app = create_app(_make_settings())
    with TestClient(app) as client:
        repo = client.app.state.services.traffic_point_repo
        repo.upsert_traffic_points("madrid_traffic_intensity", [_point("1", -3.7, 40.4)])

        r = client.get("/api/v1/traffic/points/madrid_pm:1")
        assert r.status_code == 200
        assert r.json()["data"]["id"] == "madrid_pm:1"

        r = client.get("/api/v1/traffic/points/madrid_pm:999")
        assert r.status_code == 404


def test_invalid_bbox_rejected():
    app = create_app(_make_settings())
    with TestClient(app) as client:
        r = client.get("/api/v1/traffic/points", params={"bbox": "bad"})
        assert r.status_code == 422
