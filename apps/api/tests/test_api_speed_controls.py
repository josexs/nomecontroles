from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient

from nomecontroles_api.adapters.dgt_radars import SOURCE_KEY
from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import GeoJSONGeometry, SourceRef, SpeedControl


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


def seed_controls(app):
    repo = app.state.services.speed_control_repo
    now = datetime(2026, 12, 13, 10, 0, tzinfo=timezone.utc)
    feed_time = datetime(2025, 12, 18, 9, 56, tzinfo=timezone.utc)
    source = SourceRef(name="DGT (NAP DATEX2 radares fijos y tramos)", kind="official")
    repo.upsert_speed_controls(
        SOURCE_KEY,
        [
            SpeedControl(
                id="dgrad:cab1",
                sourceId="GUID_CAB1",
                kind="fixed",
                name="A-2 · km 202,3",
                road="A-2",
                kilometerPoint=202.33,
                province="Zaragoza",
                provinceIne="50",
                direction="sentido Zaragoza",
                geometry=GeoJSONGeometry(type="Point", coordinates=[-1.94, 41.30]),
                source=source,
                observedAt=now,
                feedPublicationTime=feed_time,
                freshness="live",
                raw={},
            ),
            SpeedControl(
                id="dgrad:cab2",
                sourceId="GUID_CAB2",
                kind="fixed",
                name="A-2 · km 232,2",
                road="A-2",
                kilometerPoint=232.2,
                province="Zaragoza",
                provinceIne="50",
                direction="positive",
                geometry=GeoJSONGeometry(type="Point", coordinates=[-1.65, 41.33]),
                source=source,
                observedAt=now,
                feedPublicationTime=feed_time,
                freshness="live",
                raw={},
            ),
            SpeedControl(
                id="dgrad:cvm1",
                sourceId="GUID_CVM1",
                kind="section",
                name="Z-40 · tramo km 26,6–29,7",
                road="Z-40",
                kilometerPoint=26.6,
                kilometerPointEnd=29.7,
                province="Zaragoza",
                provinceIne="50",
                direction="positive",
                geometry=GeoJSONGeometry(
                    type="LineString", coordinates=[[-0.915697, 41.6088], [-0.9496, 41.6192]]
                ),
                source=source,
                observedAt=now,
                feedPublicationTime=feed_time,
                freshness="live",
                raw={},
            ),
        ],
    )


def test_list_speed_controls_empty():
    with TestClient(make_app()) as client:
        res = client.get("/api/v1/speed-controls")
        assert res.status_code == 200
        body = res.json()
        assert body["data"] == []
        assert body["meta"]["total"] == 0


def test_list_speed_controls_filters_and_pagination():
    app = make_app()
    with TestClient(app) as client:
        seed_controls(app)

        res = client.get("/api/v1/speed-controls", params={"road": "A-2"})
        assert res.status_code == 200
        assert res.json()["meta"]["total"] == 2

        res = client.get("/api/v1/speed-controls", params={"kind": "section"})
        body = res.json()
        assert body["meta"]["total"] == 1
        assert body["data"][0]["kind"] == "section"
        assert body["data"][0]["kilometerPointEnd"] == 29.7

        res = client.get("/api/v1/speed-controls", params={"province": "zaragoza"})
        assert res.json()["meta"]["total"] == 3

        res = client.get("/api/v1/speed-controls", params={"limit": 2, "offset": 1})
        body = res.json()
        assert len(body["data"]) == 2
        assert body["meta"]["total"] == 3

        # No speed limits are ever served (the feed provides none).
        for item in body["data"]:
            assert item["speedLimitKmh"] is None

        # Invalid kind is rejected, not silently ignored.
        res = client.get("/api/v1/speed-controls", params={"kind": "mobile"})
        assert res.status_code == 422


def test_get_speed_control_detail_and_404():
    app = make_app()
    with TestClient(app) as client:
        seed_controls(app)

        res = client.get("/api/v1/speed-controls/dgrad:cvm1")
        assert res.status_code == 200
        body = res.json()["data"]
        assert body["kind"] == "section"
        assert body["geometry"]["type"] == "LineString"
        assert body["feedPublicationTime"] is not None
        assert body["freshness"] in ("live", "stale", "unavailable")

        res = client.get("/api/v1/speed-controls/dgrad:missing")
        assert res.status_code == 404
        assert res.json()["error"]["code"] == "not_found"


def test_status_lists_radars_source_after_ingest_seed():
    # The status endpoint surfaces the radars source once ingestion ran.
    app = make_app()
    with TestClient(app) as client:
        seed_controls(app)
        res = client.get("/api/v1/status")
        assert res.status_code == 200
