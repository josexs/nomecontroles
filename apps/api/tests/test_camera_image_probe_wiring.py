from __future__ import annotations

import pytest

import nomecontroles_api.api.app as app_module
import nomecontroles_api.repositories.mongo as mongo_module
from nomecontroles_api.api.app import (
    build_camera_image_probe_services,
    build_services,
)
from nomecontroles_api.core.config import Settings


class _FakeCollection:
    def __init__(self, name: str, db: "_FakeDb"):
        self.name = name
        self.db = db

    def create_index(self, *args, **kwargs):
        self.db.index_calls.append(self.name)
        return self.name


class _FakeDb:
    def __init__(self):
        self.index_calls: list[str] = []
        self.collections: dict[str, _FakeCollection] = {}

    def __getitem__(self, name: str) -> _FakeCollection:
        col = self.collections.setdefault(name, _FakeCollection(name, self))
        return col


class _FakeAdmin:
    def __init__(self, client: "_FakeMongoClient"):
        self.client = client

    def command(self, name: str):
        self.client.commands.append(name)
        if name == "ping" and self.client.ping_error is not None:
            raise self.client.ping_error
        return {"ok": 1}


class _FakeMongoClient:
    def __init__(self, *, ping_error: Exception | None = None):
        self.ping_error = ping_error
        self.commands: list[str] = []
        self.closed = 0
        self.admin = _FakeAdmin(self)
        self.db = _FakeDb()

    def __getitem__(self, _name: str) -> _FakeDb:
        return self.db

    def close(self):
        self.closed += 1


def _settings(**overrides):
    base = dict(
        APP_ENV="development",
        MONGODB_URI="mongodb://fakehost:27017",
        MONGODB_DB="nomecontroles_test",
        DGT_CAMERA_IMAGE_PROBE_ENABLED=False,
        DGT_CAMERA_IMAGE_FINGERPRINT_ENABLED=False,
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
    )
    base.update(overrides)
    return Settings(**base)


def _patch_mongo(monkeypatch, client: _FakeMongoClient):
    monkeypatch.setattr(mongo_module, "create_mongo_client", lambda _uri: client)


def test_probe_runtime_memory_backend_builds_minimal_runtime():
    settings = _settings(MONGODB_URI="")

    runtime = build_camera_image_probe_services(settings)

    assert runtime.mongo_client is None
    assert runtime.camera_image_probe is not None


def test_probe_runtime_mongo_only_initializes_probe_repos_and_indexes(monkeypatch):
    client = _FakeMongoClient()
    _patch_mongo(monkeypatch, client)
    settings = _settings()

    runtime = build_camera_image_probe_services(settings)

    assert runtime.mongo_client is client
    assert runtime.camera_image_probe is not None
    # Only D2/probe collections should be indexed.
    assert set(client.db.index_calls) == {"camera_image_checks", "scheduler_locks"}
    # Camera repo is read-only for D2; it may reference the cameras collection,
    # but no unrelated collections/repos should be initialized.
    assert "cameras" in client.db.collections
    assert {"incidents", "speed_controls", "source_status", "ingestion_runs"}.isdisjoint(
        set(client.db.collections.keys())
    )


def test_probe_runtime_requires_mongodb_uri_in_production():
    settings = _settings(APP_ENV="production", MONGODB_URI="")

    with pytest.raises(RuntimeError, match="MONGODB_URI is required"):
        build_camera_image_probe_services(settings)


def test_probe_runtime_closes_client_when_ping_fails(monkeypatch):
    client = _FakeMongoClient(ping_error=RuntimeError("boom"))
    _patch_mongo(monkeypatch, client)
    settings = _settings()

    with pytest.raises(RuntimeError, match="Cannot reach MongoDB"):
        build_camera_image_probe_services(settings)

    assert client.closed == 1
    assert client.commands == ["ping"]


def test_probe_runtime_closes_client_when_indexing_fails(monkeypatch):
    client = _FakeMongoClient()
    _patch_mongo(monkeypatch, client)

    class _BrokenCheckRepo:
        def __init__(self, db):
            self.db = db

        def ensure_indexes(self):
            raise RuntimeError("index fail")

    monkeypatch.setattr(mongo_module, "MongoCameraImageCheckRepository", _BrokenCheckRepo)
    settings = _settings()

    with pytest.raises(RuntimeError, match="index fail"):
        build_camera_image_probe_services(settings)

    assert client.closed == 1


def test_build_services_global_still_initializes_all_repos(monkeypatch):
    client = _FakeMongoClient()
    _patch_mongo(monkeypatch, client)
    settings = _settings()

    services = build_services(settings)

    assert services.mongo_client is client
    # Global wiring must keep initializing all existing collections.
    assert {"incidents", "cameras", "speed_controls", "source_status", "ingestion_runs", "camera_image_checks", "scheduler_locks"}.issubset(
        set(client.db.collections.keys())
    )
    assert {"incidents", "cameras", "speed_controls", "source_status", "ingestion_runs", "camera_image_checks", "scheduler_locks"}.issubset(
        set(client.db.index_calls)
    )
