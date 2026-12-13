from __future__ import annotations

from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings


def _make_app(**overrides):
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


def test_admin_ingest_disabled_by_default():
    app = _make_app()
    with TestClient(app) as client:
        res = client.post("/api/v1/admin/ingest/dgt-incidents")
        assert res.status_code == 404


def test_admin_ingest_rejects_wrong_key():
    app = _make_app(ADMIN_INGEST_ENABLED=True, ADMIN_INGEST_KEY="secret")
    with TestClient(app) as client:
        res = client.post("/api/v1/admin/ingest/dgt-incidents", headers={"X-Admin-Key": "wrong"})
        assert res.status_code == 403


def test_admin_ingest_rejects_missing_key():
    app = _make_app(ADMIN_INGEST_ENABLED=True, ADMIN_INGEST_KEY="secret")
    with TestClient(app) as client:
        res = client.post("/api/v1/admin/ingest/dgt-incidents")
        assert res.status_code == 403
