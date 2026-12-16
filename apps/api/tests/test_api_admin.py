from __future__ import annotations

from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.admin_auth import hash_password
from nomecontroles_api.core.config import Settings


def _make_app(**overrides):
    base = dict(
        APP_ENV="test",
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
        MONGODB_URI="",
        CORS_ORIGINS="http://localhost:3100",
        ADMIN_USERNAME="admin",
        ADMIN_PASSWORD_HASH=hash_password("test-password-123"),
    )
    base.update(overrides)
    return create_app(Settings(**base))


def _login(client: TestClient) -> None:
    res = client.post("/api/v1/admin/login", json={"username": "admin", "password": "test-password-123"})
    assert res.status_code == 200


def test_legacy_x_admin_key_ingest_endpoints_are_not_available():
    # Legacy endpoints (X-Admin-Key auth) were removed. The old paths now fall
    # through to the session-authenticated /admin/ingest/{source_key} route,
    # so X-Admin-Key alone must NOT authorize execution.
    app = _make_app(ADMIN_INGEST_ENABLED=True)
    with TestClient(app) as client:
        for path in (
            "/api/v1/admin/ingest/dgt-incidents",
            "/api/v1/admin/ingest/dgt-cameras",
            "/api/v1/admin/ingest/dgt-radars",
        ):
            res = client.post(path, headers={"X-Admin-Key": "secret"})
            assert res.status_code == 401, path

            # Even as an authenticated admin, the legacy source keys are unknown.
            # (Modern keys are dgt_incidents_v37 / dgt_cameras_v37 / dgt_radars_v1.)
            # Fresh client to avoid session leakage confusion.
    app2 = _make_app(ADMIN_INGEST_ENABLED=True)
    with TestClient(app2) as client:
        _login(client)
        for path in (
            "/api/v1/admin/ingest/dgt-incidents",
            "/api/v1/admin/ingest/dgt-cameras",
            "/api/v1/admin/ingest/dgt-radars",
        ):
            res = client.post(path)
            assert res.status_code == 404, (path, res.text)
            assert "Unknown source" in res.text


def test_modern_ingest_endpoint_still_works_with_session_auth():
    app = _make_app(ADMIN_INGEST_ENABLED=True)
    with TestClient(app) as client:
        _login(client)
        res = client.post("/api/v1/admin/ingest/dgt_cameras_v37")
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["sourceKey"] == "dgt_cameras_v37"
        assert data["status"] == "ok"
        assert data["trigger"] == "manual"
