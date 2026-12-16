from __future__ import annotations

import importlib

import pytest

from nomecontroles_api import ingest
from nomecontroles_api.api import app as app_module


class DummyIngestion:
    def __init__(self):
        self.once_calls = 0
        self.periodic_calls = []
        self.cameras_once_calls = 0

    def run_dgt_incidents_once(self):
        self.once_calls += 1
        raise RuntimeError("boom")

    def run_dgt_cameras_once(self):
        self.cameras_once_calls += 1
        raise RuntimeError("boom")

    async def run_periodic(self, interval_seconds, stop_event=None):
        self.periodic_calls.append(interval_seconds)
        raise KeyboardInterrupt()


class FakeClient:
    instances = 0
    closed = 0

    def __init__(self, *args, **kwargs):
        type(self).instances += 1

    @property
    def admin(self):
        return self

    def command(self, *args, **kwargs):
        return {"ok": 1}

    def __getitem__(self, name):
        return {}

    def close(self):
        type(self).closed += 1


def _services_with(dummy, client=None):
    from nomecontroles_api.api.app import Services

    return Services(
        incident_repo=None,
        camera_repo=None,
        source_status_repo=None,
        ingestion=dummy,
        camera_ingestion=dummy,
        mongo_client=client,
    )


def test_check_db_creates_and_closes_exactly_one_client(monkeypatch, capsys):
    import nomecontroles_api.repositories.mongo as mongo_module

    created = []
    closed = []

    class CountingClient:
        def __init__(self, uri):
            created.append(uri)

        @property
        def admin(self):
            return self

        def command(self, *args, **kwargs):
            return {"ok": 1}

        def __getitem__(self, name):
            class FakeDB:
                def __getitem__(self, coll):
                    class Col:
                        def estimated_document_count(self):
                            return 0

                    return Col()

            return FakeDB()

        def close(self):
            closed.append(1)

    monkeypatch.setattr(mongo_module, "create_mongo_client", CountingClient)
    monkeypatch.setattr(ingest.settings, "mongodb_uri", "mongodb://h/db", raising=False)
    monkeypatch.setattr(ingest.settings, "mongodb_db", "db", raising=False)

    rc = ingest.main(["--check-db"])
    out = capsys.readouterr().out

    assert rc == 0
    assert len(created) == 1
    assert len(closed) == 1
    assert '"ok": true' in out.lower()


def test_once_closes_client_even_when_ingest_raises(monkeypatch):
    import nomecontroles_api.repositories.mongo as mongo_module

    dummy = DummyIngestion()
    client = FakeClient()
    FakeClient.instances = 0
    FakeClient.closed = 0
    monkeypatch.setattr(
        ingest, "build_services", lambda settings: _services_with(dummy, client)
    )
    monkeypatch.setattr(ingest, "setup_logging", lambda level: None)

    with pytest.raises(RuntimeError, match="boom"):
        ingest.main(["--once"])
    assert dummy.once_calls == 1
    assert FakeClient.closed == 1


def test_loop_closes_client_on_interrupt(monkeypatch):
    dummy = DummyIngestion()
    client = FakeClient()
    FakeClient.instances = 0
    FakeClient.closed = 0
    monkeypatch.setattr(
        ingest, "build_services", lambda settings: _services_with(dummy, client)
    )
    monkeypatch.setattr(ingest, "setup_logging", lambda level: None)

    with pytest.raises(KeyboardInterrupt):
        ingest.main(["--loop", "--interval", "60"])
    assert dummy.periodic_calls == [60]
    assert FakeClient.closed == 1


def test_importing_api_app_creates_no_mongo_clients(monkeypatch):
    import nomecontroles_api.repositories.mongo as mongo_module

    created = []
    real = mongo_module.create_mongo_client

    def counting(uri):
        created.append(uri)
        return real(uri)

    monkeypatch.setattr(mongo_module, "create_mongo_client", counting)
    importlib.reload(app_module)
    assert created == []


def test_create_app_alone_opens_no_connections(monkeypatch):
    import nomecontroles_api.repositories.mongo as mongo_module
    from nomecontroles_api.api.app import create_app
    from nomecontroles_api.core.config import Settings

    created = []
    real = mongo_module.create_mongo_client

    def counting(uri):
        created.append(uri)
        return real(uri)

    monkeypatch.setattr(mongo_module, "create_mongo_client", counting)
    create_app(Settings(APP_ENV="test", MONGODB_URI="mongodb://h/db", CORS_ORIGINS="http://localhost:3100"))
    assert created == []
