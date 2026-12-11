from __future__ import annotations

from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings


def test_default_poll_interval_is_disabled():
    s = Settings(_env_file=None)
    assert s.dgt_incidents_poll_interval_seconds == 0


def test_app_lifespan_does_not_start_periodic_ingestion_by_default(monkeypatch):
    # Ensure no background ingestion loop is started when interval is default (0).
    started = {"called": False}

    async def fake_run_periodic(self, interval_seconds, stop_event=None):
        started["called"] = True

    monkeypatch.setattr("nomecontroles_api.services.ingestion.IngestionService.run_periodic", fake_run_periodic)

    app = create_app(Settings(_env_file=None, APP_ENV="test", MONGODB_URI=""))
    with TestClient(app):
        pass

    assert started["called"] is False
