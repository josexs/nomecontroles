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
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
        MONGODB_URI="",
        CORS_ORIGINS="http://localhost:3100",
    )
    base.update(overrides)
    return create_app(Settings(**base))


def seed_cameras(app, n: int = 3):
    repo = app.state.services.camera_repo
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
    with TestClient(make_app()) as client:
        res = client.get("/api/v1/cameras")
        assert res.status_code == 200
        body = res.json()
        assert body["data"] == []
        assert body["meta"]["total"] == 0


def test_list_cameras_filters_and_pagination():
    app = make_app()
    with TestClient(app) as client:
        seed_cameras(app)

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
        assert item["imageUrl"] is None  # seeded cameras carry no feed URL
        assert "etraffic" not in res.text


def test_get_camera_detail_and_404():
    app = make_app()
    with TestClient(app) as client:
        seed_cameras(app, n=1)

        res = client.get("/api/v1/cameras/dgtcam:100")
        assert res.status_code == 200
        body = res.json()["data"]
        assert body["road"] == "A-62"
        assert body["freshness"] in ("live", "stale", "unavailable")

        res = client.get("/api/v1/cameras/dgtcam:missing")
        assert res.status_code == 404
        assert res.json()["error"]["code"] == "not_found"


def test_list_cameras_q_matches_source_id_and_internal_id():
    app = make_app()
    now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
    with TestClient(app) as client:
        app.state.services.camera_repo.upsert_cameras(
            SOURCE_KEY,
            [
                Camera(
                    id="dgtcam:163994",
                    sourceId="163994",
                    name="M-601 · MADRID",
                    road="M-601",
                    roadDestination="MADRID",
                    kilometerPoint=12.5,
                    province="MADRID",
                    direction="positive",
                    status="unknown",
                    geometry=GeoJSONGeometry(type="Point", coordinates=[-4.021549, 40.734272]),
                    source=SourceRef(name="DGT (NAP DATEX2 v3.7 cameras)", kind="official"),
                    observedAt=now,
                    lastUpdateAt=now,
                    imageUrl="https://etraffic.dgt.es/camarasEtraffic/163994.jpg",
                    freshness="live",
                    raw={},
                )
            ],
        )

        by_source = client.get("/api/v1/cameras", params={"q": "163994"})
        assert by_source.status_code == 200
        assert by_source.json()["meta"]["total"] == 1
        assert by_source.json()["data"][0]["sourceId"] == "163994"

        by_internal = client.get("/api/v1/cameras", params={"q": "dgtcam:163994"})
        assert by_internal.status_code == 200
        assert by_internal.json()["meta"]["total"] == 1
        assert by_internal.json()["data"][0]["id"] == "dgtcam:163994"

        by_km = client.get("/api/v1/cameras", params={"q": "12.5"})
        assert by_km.status_code == 200
        assert by_km.json()["meta"]["total"] == 1

        no_match = client.get("/api/v1/cameras", params={"q": "999999"})
        assert no_match.status_code == 200
        assert no_match.json()["meta"]["total"] == 0


def test_camera_image_url_is_exposed_as_hotlink_metadata():
    app = make_app()
    now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
    with TestClient(app) as client:
        app.state.services.camera_repo.upsert_cameras(
            SOURCE_KEY,
            [
                Camera(
                    id="dgtcam:176130",
                    sourceId="176130",
                    name="A-62 · test",
                    road="A-62",
                    province="BURGOS",
                    direction="negative",
                    status="unknown",
                    geometry=GeoJSONGeometry(type="Point", coordinates=[-3.9, 42.2]),
                    source=SourceRef(name="DGT (NAP DATEX2 v3.7 cameras)", kind="official"),
                    observedAt=now,
                    lastUpdateAt=now,
                    imageUrl="https://etraffic.dgt.es/camarasEtraffic/176130.jpg",
                    freshness="live",
                    raw={},
                )
            ],
        )
        item = client.get("/api/v1/cameras").json()["data"][0]
        assert item["imageUrl"] == "https://etraffic.dgt.es/camarasEtraffic/176130.jpg"
        detail = client.get("/api/v1/cameras/dgtcam:176130").json()["data"]
        assert detail["imageUrl"] == "https://etraffic.dgt.es/camarasEtraffic/176130.jpg"


def test_status_includes_camera_source_after_ingest_seed():
    from nomecontroles_api.domain.models import SourceStatus

    app = make_app()
    now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
    with TestClient(app) as client:
        seed_cameras(app, n=1)
        # Simulate a successful ingestion status entry.
        app.state.services.source_status_repo.upsert(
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
        res = client.get("/api/v1/status")
        assert res.status_code == 200
        keys = [s["sourceKey"] for s in res.json()["data"]["sources"]]
        assert SOURCE_KEY in keys


def test_legacy_camera_ingest_endpoint_removed():
    # Legacy X-Admin-Key endpoint removed; old path must not execute via X-Admin-Key.
    with TestClient(make_app(ADMIN_INGEST_ENABLED=True, ADMIN_INGEST_KEY="secret")) as client:
        res = client.post("/api/v1/admin/ingest/dgt-cameras", headers={"X-Admin-Key": "secret"})
        assert res.status_code == 401  # falls through to session-auth route, not legacy handler
        res2 = client.post("/api/v1/admin/ingest/dgt-cameras")
        assert res2.status_code == 401


def _seed_camera_with_observed_at(app, camera_id: str, observed_at):
    repo = app.state.services.camera_repo
    now = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)
    repo.upsert_cameras(
        "dgt_cameras_v37",
        [
            Camera(
                id=camera_id,
                sourceId=camera_id,
                name="A-62 \u00b7 test",
                road="A-62",
                province="BURGOS",
                direction="negative",
                status="unknown",
                geometry=GeoJSONGeometry(type="Point", coordinates=[-3.9, 42.2]),
                source=SourceRef(name="DGT (NAP DATEX2 v3.7 cameras)", kind="official"),
                observedAt=observed_at,
                lastUpdateAt=now,
                freshness="live",
                raw={},
            )
        ],
    )


def test_default_threshold_matches_hourly_feed_cadence():
    # Default DGT_CAMERAS_STALE_AFTER_SECONDS is 7200 (2h).
    assert Settings().dgt_cameras_stale_after_seconds == 7200
    from datetime import timedelta

    # Anchor to the real clock: freshness is computed on read with now().
    now = datetime.now(timezone.utc)
    app = make_app()

    with TestClient(app) as client:
        _seed_camera_with_observed_at(app, "dgtcam:fresh", now - timedelta(minutes=10))
        _seed_camera_with_observed_at(app, "dgtcam:within", now - timedelta(hours=1, minutes=59))
        _seed_camera_with_observed_at(app, "dgtcam:over", now - timedelta(hours=2, minutes=1))
        assert client.get("/api/v1/cameras/dgtcam:fresh").json()["data"]["freshness"] == "live"
        assert client.get("/api/v1/cameras/dgtcam:within").json()["data"]["freshness"] == "live"
        assert client.get("/api/v1/cameras/dgtcam:over").json()["data"]["freshness"] == "stale"


def test_explicit_threshold_is_honored():
    from datetime import timedelta

    now = datetime.now(timezone.utc)
    app = make_app(DGT_CAMERAS_STALE_AFTER_SECONDS=60)

    with TestClient(app) as client:
        _seed_camera_with_observed_at(app, "dgtcam:old", now - timedelta(minutes=5))
        assert client.get("/api/v1/cameras/dgtcam:old").json()["data"]["freshness"] == "stale"
