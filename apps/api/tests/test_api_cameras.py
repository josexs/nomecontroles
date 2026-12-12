from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient

from nomecontroles_api.adapters.dgt_cameras import SOURCE_KEY
from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import Camera, GeoJSONGeometry, SourceRef


def make_app(**overrides):
    base = dict(
        APP_ENV="test",
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        MONGODB_URI="",
        CORS_ORIGINS="http://localhost:3100",
    )
    base.update(overrides)
    return create_app(Settings(**base))


def seed_cameras(app, n: int = 3):
    repo = app.state.camera_repo
    now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
    roads = ["A-62", "A-62", "AP-6"]
    provinces = ["BURGOS", "BURGOS", "MADRID"]
    for i in range(n):
        repo.upsert_cameras(
            SOURCE_KEY,
            [
                Camera(
                    id=f"dgtcam:{100 + i}",
                    sourceId=str(100 + i),
                    name=f"{roads[i]} · test",
                    road=roads[i],
                    province=provinces[i],
                    direction="negative",
                    status="unknown",
                    geometry=GeoJSONGeometry(type="Point", coordinates=[-3.9, 42.2 + i * 0.01]),
                    source=SourceRef(name="DGT (NAP DATEX2 v3.7 cameras)", kind="official"),
                    observedAt=now,
                    lastUpdateAt=now,
                    freshness="live",
                    raw={},
                )
            ],
        )


def test_list_cameras_empty():
    client = TestClient(make_app())
    res = client.get("/api/v1/cameras")
    assert res.status_code == 200
    body = res.json()
    assert body["data"] == []
    assert body["meta"]["total"] == 0


def test_list_cameras_filters_and_pagination():
    app = make_app()
    seed_cameras(app)
    client = TestClient(app)

    res = client.get("/api/v1/cameras", params={"road": "A-62"})
    assert res.status_code == 200
    assert res.json()["meta"]["total"] == 2

    res = client.get("/api/v1/cameras", params={"province": "madrid"})
    assert res.json()["meta"]["total"] == 1

    res = client.get("/api/v1/cameras", params={"limit": 2, "offset": 1})
    body = res.json()
    assert len(body["data"]) == 2
    assert body["meta"]["total"] == 3

    item = body["data"][0]
    assert item["geometry"]["type"] == "Point"
    assert "imageUrl" not in item
    assert "etraffic" not in res.text


def test_get_camera_detail_and_404():
    app = make_app()
    seed_cameras(app, n=1)
    client = TestClient(app)

    res = client.get("/api/v1/cameras/dgtcam:100")
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["road"] == "A-62"
    assert body["freshness"] in ("live", "stale", "unavailable")

    res = client.get("/api/v1/cameras/dgtcam:missing")
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "not_found"


def test_status_includes_camera_source_after_ingest_seed():
    app = make_app()
    seed_cameras(app, n=1)
    # Simulate a successful ingestion status entry.
    from nomecontroles_api.domain.models import SourceStatus

    now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
    app.state.source_status_repo.upsert(
        SourceStatus(
            sourceKey=SOURCE_KEY,
            name="DGT (NAP DATEX2 v3.7 cameras)",
            kind="official",
            url="https://nap.dgt.es/en/dataset/camaras-dgt-datex2-v3-7",
            enabled=True,
            lastAttemptAt=now,
            lastSuccessAt=now,
            lastRunStatus="ok",
            freshness="live",
            staleAfterSeconds=300,
        )
    )
    client = TestClient(app)
    res = client.get("/api/v1/status")
    assert res.status_code == 200
    keys = [s["sourceKey"] for s in res.json()["data"]["sources"]]
    assert SOURCE_KEY in keys


def test_admin_camera_ingest_disabled_by_default():
    client = TestClient(make_app())
    res = client.post("/api/v1/admin/ingest/dgt-cameras")
    assert res.status_code == 404


def test_admin_camera_ingest_rejects_wrong_key():
    client = TestClient(make_app(ADMIN_INGEST_ENABLED=True, ADMIN_INGEST_KEY="secret"))
    res = client.post("/api/v1/admin/ingest/dgt-cameras", headers={"X-Admin-Key": "wrong"})
    assert res.status_code == 403


def test_admin_camera_ingest_rejects_missing_key():
    client = TestClient(make_app(ADMIN_INGEST_ENABLED=True, ADMIN_INGEST_KEY="secret"))
    res = client.post("/api/v1/admin/ingest/dgt-cameras")
    assert res.status_code == 403
