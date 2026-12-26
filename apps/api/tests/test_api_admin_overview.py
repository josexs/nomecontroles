from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.admin_auth import hash_password
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import Camera, Incident, SourceRef, SourceStatus, SpeedControl

# Generated per test run: no fixed credential lives in the test source.
TEST_PASSWORD = secrets.token_urlsafe(24)
PASSWORD_HASH = hash_password(TEST_PASSWORD)


def _make_app(**overrides):
    base = dict(
        APP_ENV="test",
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
        MONGODB_URI="",
        CORS_ORIGINS="http://localhost:3100,http://127.0.0.1:3100",
        ADMIN_USERNAME="admin",
        ADMIN_PASSWORD_HASH=PASSWORD_HASH,
    )
    base.update(overrides)
    return create_app(Settings(**base))


def _login(client: TestClient):
    res = client.post("/api/v1/admin/login", json={"username": "admin", "password": TEST_PASSWORD})
    assert res.status_code == 200
    return res


def _incident(i: int) -> Incident:
    now = datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc)
    return Incident(
        id=f"dgt:{i}",
        sourceId=f"sit:1:rec:{i}",
        road="A-6",
        title="Obras",
        description="",
        location="Madrid km 10",
        severity="minor",
        status="active",
        category="works",
        reportedAt=now,
        updatedAt=now,
        source=SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official"),
        observedAt=now,
        freshness="live",
        raw={"sourceKey": "dgt_incidents_v37"},
    )


def _camera(i: int) -> Camera:
    now = datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc)
    return Camera(
        id=f"dgtcam:{i}",
        sourceId=f"cam:{i}",
        name=f"Cámara {i}",
        road="A-6",
        source=SourceRef(name="DGT (NAP DATEX2 v3.7 cameras)", kind="official"),
        observedAt=now,
        freshness="live",
        raw={"sourceKey": "dgt_cameras_v37"},
    )


def _control(i: int) -> SpeedControl:
    now = datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc)
    return SpeedControl(
        id=f"dgrad:{i}",
        sourceId=f"ctl:{i}",
        kind="fixed",
        name=f"Control {i}",
        road="A-6",
        source=SourceRef(name="DGT (NAP DATEX2 radares fijos y tramos)", kind="official"),
        observedAt=now,
        freshness="live",
        raw={"sourceKey": "dgt_radars_v1"},
    )


def _seed_full(client: TestClient):
    services = client.app.state.services
    services.incident_repo.upsert_incidents("dgt_incidents_v37", [_incident(1), _incident(2)])
    services.camera_repo.upsert_cameras("dgt_cameras_v37", [_camera(1)])
    services.speed_control_repo.upsert_speed_controls("dgt_radars_v1", [_control(1), _control(2), _control(3)])
    now = datetime.now(timezone.utc)
    services.source_status_repo.upsert(
        SourceStatus(
            sourceKey="dgt_incidents_v37",
            name="DGT (NAP DATEX2 v3.7 incidents)",
            url="https://nap.dgt.es/en/dataset/incidencias-dgt-datex2-v3-7",
            lastAttemptAt=now,
            lastSuccessAt=now,
            lastRecordCount=2,
            lastDurationMs=120,
            lastRunStatus="ok",
            freshness="live",
            staleAfterSeconds=300,
        )
    )
    services.source_status_repo.upsert(
        SourceStatus(
            sourceKey="dgt_cameras_v37",
            name="DGT (NAP DATEX2 v3.7 cameras)",
            url="https://nap.dgt.es/en/dataset/camaras-dgt-datex2-v3-7",
            lastAttemptAt=now,
            lastSuccessAt=now - timedelta(hours=5),
            lastErrorAt=now,
            lastError="timeout",
            lastRecordCount=1,
            lastDurationMs=80,
            lastRunStatus="error",
            freshness="stale",
            staleAfterSeconds=7200,
        )
    )
    # dgt_radars_v1 intentionally absent: never ingested -> unknown.


def test_overview_reports_real_counts_and_source_states():
    app = _make_app()
    with TestClient(app) as client:
        _seed_full(client)
        _login(client)
        res = client.get("/api/v1/admin/overview")
        assert res.status_code == 200
        data = res.json()["data"]

        assert data["api"]["status"] == "ok"
        assert data["api"]["service"] == "nomecontroles-api"

        # Memory backend in tests: explicit, never presented as MongoDB.
        assert data["mongo"] == {"backend": "memory", "connected": False, "latencyMs": None}

        assert data["counts"] == {"incidents": 2, "cameras": 1, "speedControls": 3, "trafficPoints": 0}

        by_key = {s["sourceKey"]: s for s in data["sources"]}
        assert set(by_key) == {"dgt_incidents_v37", "dgt_cameras_v37", "dgt_radars_v1", "madrid_traffic_intensity"}

        incidents = by_key["dgt_incidents_v37"]
        assert incidents["freshness"] == "live"
        assert incidents["lastRunStatus"] == "ok"
        assert incidents["lastRecordCount"] == 2
        assert incidents["lastSuccessAt"] is not None

        cameras = by_key["dgt_cameras_v37"]
        assert cameras["lastRunStatus"] == "error"
        assert cameras["lastError"] == "timeout"
        assert cameras["lastErrorAt"] is not None

        # Never ingested: unknown, not fabricated as healthy.
        radars = by_key["dgt_radars_v1"]
        assert radars["freshness"] == "unavailable"
        assert radars["lastSuccessAt"] is None
        assert radars["lastRunStatus"] is None


def test_overview_counts_follow_the_real_collections():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        assert client.get("/api/v1/admin/overview").json()["data"]["counts"] == {
            "incidents": 0,
            "cameras": 0,
            "speedControls": 0,
            "trafficPoints": 0,
        }
        services = client.app.state.services
        services.incident_repo.upsert_incidents("dgt_incidents_v37", [_incident(9)])
        res = client.get("/api/v1/admin/overview")
        assert res.json()["data"]["counts"]["incidents"] == 1


class _PingOk:
    @property
    def admin(self):
        return self

    def command(self, name):
        assert name == "ping"
        return {"ok": 1}


class _PingFail:
    @property
    def admin(self):
        return self

    def command(self, name):
        raise RuntimeError("connection refused")


def test_overview_mongo_connected_and_unreachable():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        services = client.app.state.services

        services.mongo_client = _PingOk()
        res = client.get("/api/v1/admin/overview")
        mongo = res.json()["data"]["mongo"]
        assert mongo["backend"] == "mongodb"
        assert mongo["connected"] is True
        assert isinstance(mongo["latencyMs"], float) and mongo["latencyMs"] >= 0

        services.mongo_client = _PingFail()
        res = client.get("/api/v1/admin/overview")
        mongo = res.json()["data"]["mongo"]
        assert mongo == {"backend": "mongodb", "connected": False, "latencyMs": None}


def test_overview_count_failure_is_generic_without_internals():
    app = _make_app()
    with TestClient(app, raise_server_exceptions=False) as client:
        _login(client)

        def _boom() -> int:
            raise RuntimeError("mongodb+srv://admin:s3cret@cluster boom")

        client.app.state.services.incident_repo.count = _boom  # type: ignore[method-assign]
        res = client.get("/api/v1/admin/overview")
        assert res.status_code == 500
        body = res.json()
        assert body["error"]["code"] == "internal_error"
        assert body["error"]["message"] == "Internal server error"
        assert "s3cret" not in res.text
        assert "boom" not in res.text
