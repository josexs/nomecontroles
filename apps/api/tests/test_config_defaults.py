from __future__ import annotations

import pytest

from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings


def test_default_poll_intervals_are_manual_only():
    # Manual-only by default: without explicit configuration no scheduler runs.
    s = Settings(_env_file=None)
    assert s.dgt_incidents_poll_interval_seconds == 0
    assert s.dgt_cameras_poll_interval_seconds == 0
    assert s.dgt_radars_poll_interval_seconds == 0
    assert s.dgt_radars_stale_after_seconds == 172800


def test_app_lifespan_does_not_start_periodic_ingestion_when_disabled(monkeypatch):
    # Ensure no background ingestion loop is started when intervals are 0.
    started = {"incidents": False, "cameras": False, "radars": False}

    async def fake_incidents_run_periodic(self, interval_seconds, stop_event=None):
        started["incidents"] = True

    async def fake_cameras_run_periodic(self, interval_seconds, stop_event=None):
        started["cameras"] = True

    async def fake_radars_run_periodic(self, interval_seconds, stop_event=None):
        started["radars"] = True

    monkeypatch.setattr(
        "nomecontroles_api.services.ingestion.IngestionService.run_periodic",
        fake_incidents_run_periodic,
    )
    monkeypatch.setattr(
        "nomecontroles_api.services.camera_ingestion.CameraIngestionService.run_periodic",
        fake_cameras_run_periodic,
    )
    monkeypatch.setattr(
        "nomecontroles_api.services.radar_ingestion.RadarIngestionService.run_periodic",
        fake_radars_run_periodic,
    )

    app = create_app(
        Settings(
            _env_file=None,
            APP_ENV="test",
            MONGODB_URI="",
            DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
            DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
            DGT_RADARS_POLL_INTERVAL_SECONDS=0,
        )
    )
    with TestClient(app):
        pass

    assert started == {"incidents": False, "cameras": False, "radars": False}


def test_app_lifespan_starts_no_loops_with_default_config(monkeypatch):
    # A normal startup with no explicit intervals must not start any
    # ingestion loop (manual-only by default).
    calls: dict[str, int] = {}

    async def fake_run_periodic(self, interval_seconds, stop_event=None):
        calls[type(self).__name__] = interval_seconds

    monkeypatch.setattr(
        "nomecontroles_api.services.ingestion.IngestionService.run_periodic",
        fake_run_periodic,
    )
    monkeypatch.setattr(
        "nomecontroles_api.services.camera_ingestion.CameraIngestionService.run_periodic",
        fake_run_periodic,
    )
    monkeypatch.setattr(
        "nomecontroles_api.services.radar_ingestion.RadarIngestionService.run_periodic",
        fake_run_periodic,
    )

    app = create_app(Settings(_env_file=None, APP_ENV="test", MONGODB_URI=""))
    with TestClient(app):
        pass

    assert calls == {}


def test_app_lifespan_starts_only_explicitly_enabled_loops(monkeypatch):
    # Opt-in is per source: only the explicitly configured interval starts
    # its loop, with the configured value.
    calls: dict[str, int] = {}

    async def fake_incidents_run_periodic(self, interval_seconds, stop_event=None):
        calls["incidents"] = interval_seconds

    async def fake_cameras_run_periodic(self, interval_seconds, stop_event=None):
        calls["cameras"] = interval_seconds

    async def fake_radars_run_periodic(self, interval_seconds, stop_event=None):
        calls["radars"] = interval_seconds

    monkeypatch.setattr(
        "nomecontroles_api.services.ingestion.IngestionService.run_periodic",
        fake_incidents_run_periodic,
    )
    monkeypatch.setattr(
        "nomecontroles_api.services.camera_ingestion.CameraIngestionService.run_periodic",
        fake_cameras_run_periodic,
    )
    monkeypatch.setattr(
        "nomecontroles_api.services.radar_ingestion.RadarIngestionService.run_periodic",
        fake_radars_run_periodic,
    )

    app = create_app(
        Settings(
            _env_file=None,
            APP_ENV="test",
            MONGODB_URI="",
            DGT_INCIDENTS_POLL_INTERVAL_SECONDS=45,
        )
    )
    with TestClient(app):
        pass

    assert calls == {"incidents": 45}


def test_app_lifespan_starts_all_polling_loops_with_configured_intervals(monkeypatch):
    # Explicit positive intervals start every loop with the configured value.
    calls: dict[str, int] = {}

    async def fake_incidents_run_periodic(self, interval_seconds, stop_event=None):
        calls["incidents"] = interval_seconds

    async def fake_cameras_run_periodic(self, interval_seconds, stop_event=None):
        calls["cameras"] = interval_seconds

    async def fake_radars_run_periodic(self, interval_seconds, stop_event=None):
        calls["radars"] = interval_seconds

    monkeypatch.setattr(
        "nomecontroles_api.services.ingestion.IngestionService.run_periodic",
        fake_incidents_run_periodic,
    )
    monkeypatch.setattr(
        "nomecontroles_api.services.camera_ingestion.CameraIngestionService.run_periodic",
        fake_cameras_run_periodic,
    )
    monkeypatch.setattr(
        "nomecontroles_api.services.radar_ingestion.RadarIngestionService.run_periodic",
        fake_radars_run_periodic,
    )

    app = create_app(
        Settings(
            _env_file=None,
            APP_ENV="test",
            MONGODB_URI="",
            DGT_INCIDENTS_POLL_INTERVAL_SECONDS=90,
            DGT_CAMERAS_POLL_INTERVAL_SECONDS=3600,
            DGT_RADARS_POLL_INTERVAL_SECONDS=86400,
        )
    )
    with TestClient(app):
        pass

    assert calls == {"incidents": 90, "cameras": 3600, "radars": 86400}


def test_lifespan_waits_for_polling_tasks_before_mongo_close(monkeypatch):
    # Regression guard: shutdown waits for the loops (stop_event + gather),
    # it never fire-and-forgets them and never cancels an in-flight cycle.
    import asyncio

    from nomecontroles_api.services.camera_ingestion import CameraIngestionService
    from nomecontroles_api.services.ingestion import IngestionService

    waited = {"count": 0}
    real_gather = asyncio.gather

    async def counting_gather(*args, **kwargs):
        waited["count"] += 1
        return await real_gather(*args, **kwargs)

    async def hanging_run_periodic(self, interval_seconds, stop_event=None):
        # Mirror the real loops: block until the shutdown wakes us.
        if stop_event is not None:
            await stop_event.wait()
        else:
            await asyncio.sleep(60)

    monkeypatch.setattr(asyncio, "gather", counting_gather)
    monkeypatch.setattr(IngestionService, "run_periodic", hanging_run_periodic)
    monkeypatch.setattr(CameraIngestionService, "run_periodic", hanging_run_periodic)

    app = create_app(
        Settings(
            _env_file=None,
            APP_ENV="test",
            MONGODB_URI="",
            DGT_INCIDENTS_POLL_INTERVAL_SECONDS=30,
            DGT_CAMERAS_POLL_INTERVAL_SECONDS=30,
        )
    )
    with TestClient(app):
        pass

    assert waited["count"] == 1


def test_cors_origins_reject_wildcard_with_credentials():
    from pydantic import ValidationError
    from nomecontroles_api.core.config import Settings

    with pytest.raises(ValidationError) as exc:
        Settings(CORS_ORIGINS="*")
    assert "CORS_ORIGINS must not contain '*'" in str(exc.value)

    # Explicit origins remain valid.
    s = Settings(CORS_ORIGINS="https://admin.example.com,https://web.example.com")
    assert s.cors_origins_list() == ["https://admin.example.com", "https://web.example.com"]
