from __future__ import annotations

from datetime import datetime, timezone
from unittest import mock
from unittest import mock

import mongomock
import pytest
from fastapi.testclient import TestClient
from pymongo.errors import ServerSelectionTimeoutError

import nomecontroles_api.repositories.mongo as mongo_module
from nomecontroles_api.adapters.dgt_cameras import SOURCE_KEY as CAM_SOURCE_KEY
from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import Camera, GeoJSONGeometry, Incident, SourceRef
from nomecontroles_api.repositories.memory import (
    InMemoryCameraRepository,
    InMemoryIncidentRepository,
    InMemorySourceStatusRepository,
)
from nomecontroles_api.repositories.mongo import (
    MongoCameraRepository,
    MongoIncidentRepository,
    MongoSourceStatusRepository,
)
from nomecontroles_api.services.camera_ingestion import CameraIngestionService

TEST_DB = "nomecontroles_test"


def _settings(**overrides):
    base = dict(
        APP_ENV="test",
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
        MONGODB_URI="",
        MONGODB_DATABASE=TEST_DB,
        CORS_ORIGINS="http://localhost:3100",
    )
    base.update(overrides)
    return Settings(**base)


@pytest.fixture()
def mongo_client(monkeypatch):
    client = mongomock.MongoClient()
    monkeypatch.setattr(mongo_module, "create_mongo_client", lambda uri: client)
    return client


def _seed_cameras(repo, n: int = 3):
    from nomecontroles_api.adapters.dgt_cameras import SOURCE_KEY

    now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
    roads = ["A-62", "A-62", "AP-6"]
    for i in range(n):
        repo.upsert_cameras(
            SOURCE_KEY,
            [
                Camera(
                    id=f"dgtcam:{i}",
                    sourceId=str(i),
                    name=f"{roads[i]} · test",
                    road=roads[i],
                    province="BURGOS",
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


def _seed_incidents(repo):
    from nomecontroles_api.adapters.dgt_datex2 import SOURCE_KEY

    now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
    repo.upsert_incidents(
        SOURCE_KEY,
        [
            Incident(
                id="dgt:1",
                sourceId="sit:1:rec:1",
                road="A-6",
                title="Obras",
                description="",
                location="",
                province="Madrid",
                severity="minor",
                status="active",
                category="works",
                reportedAt=now,
                updatedAt=now,
                source=SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official"),
                observedAt=now,
                freshness="live",
                raw={"sourceKey": SOURCE_KEY},
            )
        ],
    )


# 1-2. Explicit backend selection -------------------------------------------


def test_memory_selected_when_no_uri():
    app = create_app(_settings())
    with TestClient(app):
        assert isinstance(app.state.services.incident_repo, InMemoryIncidentRepository)
        assert isinstance(app.state.services.camera_repo, InMemoryCameraRepository)
        assert isinstance(app.state.services.source_status_repo, InMemorySourceStatusRepository)
        assert app.state.services.mongo_client is None


def test_mongo_selected_when_uri_configured(mongo_client, monkeypatch):
    import nomecontroles_api.api.app as app_module

    seen = {}
    real_factory = mongo_module.create_mongo_client

    def spy(uri):
        seen["uri"] = uri
        return real_factory(uri)

    monkeypatch.setattr(mongo_module, "create_mongo_client", spy)
    monkeypatch.setattr(app_module, "create_mongo_client", spy, raising=False)
    # build_services imports create_mongo_client inside repositories.mongo,
    # so patching the mongo module attribute is enough.
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    with TestClient(app):
        assert seen["uri"] == "mongodb://testhost:27017/db"
        assert isinstance(app.state.services.incident_repo, MongoIncidentRepository)
        assert isinstance(app.state.services.camera_repo, MongoCameraRepository)
        assert isinstance(app.state.services.source_status_repo, MongoSourceStatusRepository)
        assert app.state.services.mongo_client is not None


# 3. No silent fallback ------------------------------------------------------


class _FailingClient:
    closed = 0

    def __init__(self, *args, **kwargs):
        pass

    @property
    def admin(self):
        return self

    def command(self, *args, **kwargs):
        raise ServerSelectionTimeoutError("timed out selecting server")

    def __getitem__(self, name):
        raise AssertionError("must fail before touching any database")

    def close(self):
        type(self).closed += 1


def test_unreachable_mongo_fails_fast_without_secrets(monkeypatch):
    monkeypatch.setattr(mongo_module, "create_mongo_client", _FailingClient)
    uri = "mongodb://secretuser:S3cr3t@example.mongo.test:27017/db"
    app = create_app(_settings(MONGODB_URI=uri))
    with pytest.raises(RuntimeError) as exc:
        with TestClient(app):
            pass
    message = str(exc.value)
    assert "example.mongo.test" in message  # host only, for diagnostics
    assert "secretuser" not in message
    assert "S3cr3t" not in message
    assert "mongodb://" not in message
    # The partially created client was closed during startup failure.
    assert _FailingClient.closed >= 1


def test_production_without_uri_refuses_memory():
    app = create_app(_settings(APP_ENV="production", MONGODB_URI=""))
    with pytest.raises(RuntimeError, match="MONGODB_URI is required"):
        with TestClient(app):
            pass


# 4. Indexes ------------------------------------------------------------------


def test_mongo_indexes_created(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    with TestClient(app):
        db = app.state.services.mongo_client[TEST_DB]

        cam_indexes = db["cameras"].index_information()
        assert any(info.get("unique") and ("source.name", 1) in info["key"] and ("sourceId", 1) in info["key"] for info in cam_indexes.values()), cam_indexes
        assert any(("geometry", "2dsphere") in info["key"] for info in cam_indexes.values()), cam_indexes

        inc_indexes = db["incidents"].index_information()
        assert any(info.get("unique") for info in inc_indexes.values()), inc_indexes
        assert any(("geometry", "2dsphere") in info["key"] for info in inc_indexes.values()), inc_indexes

        status_indexes = db["source_status"].index_information()
        assert any(info.get("unique") for info in status_indexes.values()), status_indexes


# 5-6. Idempotent upserts -----------------------------------------------------


def test_camera_upsert_idempotent_on_mongo(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    with TestClient(app):
        repo = app.state.services.camera_repo
        _seed_cameras(repo)
        _seed_cameras(repo)
        _items, total = repo.list_cameras(limit=10, offset=0)
        assert total == 3


def test_incident_upsert_idempotent_on_mongo(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    with TestClient(app):
        repo = app.state.services.incident_repo
        _seed_incidents(repo)
        _seed_incidents(repo)
        _items, total = repo.list_incidents(limit=10, offset=0)
        assert total == 1


# 7. Source status persistence -------------------------------------------------


def test_source_status_persists(mongo_client):
    from nomecontroles_api.domain.models import SourceStatus

    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    with TestClient(app):
        now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
        app.state.services.source_status_repo.upsert(
            SourceStatus(
                sourceKey=CAM_SOURCE_KEY,
                name="DGT (NAP DATEX2 v3.7 cameras)",
                kind="official",
                url="https://nap.dgt.es/en/dataset/camaras-dgt-datex2-v3-7",
                enabled=True,
                lastAttemptAt=now,
                lastSuccessAt=now,
                lastRunStatus="ok",
                freshness="live",
                staleAfterSeconds=7200,
            )
        )
        stored = app.state.services.source_status_repo.get(CAM_SOURCE_KEY)
        assert stored is not None
        assert stored.lastRunStatus == "ok"
        assert stored.lastSuccessAt == now
        assert [s.sourceKey for s in app.state.services.source_status_repo.list()] == [CAM_SOURCE_KEY]


# 8. Pagination and filters ----------------------------------------------------


def test_pagination_and_filters_on_mongo(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    with TestClient(app):
        repo = app.state.services.camera_repo
        _seed_cameras(repo)
        _items, total = repo.list_cameras(road="A-62")
        assert total == 2
        _items, total = repo.list_cameras(road="a-62", province="burgos")
        assert total == 2
        page1, total = repo.list_cameras(limit=2, offset=0)
        page2, _total2 = repo.list_cameras(limit=2, offset=2)
        assert total == 3
        assert {c.sourceId for c in page1} | {c.sourceId for c in page2} == {"0", "1", "2"}


# 9. GeoJSON storage ------------------------------------------------------------


def test_geometries_stored_as_valid_geojson(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    with TestClient(app):
        _seed_cameras(app.state.services.camera_repo)
        db = app.state.services.mongo_client[TEST_DB]
        docs = list(db["cameras"].find({}))
        assert len(docs) == 3
        for doc in docs:
            geom = doc["geometry"]
            assert geom["type"] == "Point"
            lng, lat = geom["coordinates"]
            assert -180 <= lng <= 180 and -90 <= lat <= 90
        # Full $near execution requires a real server; the 2dsphere index
        # declaration above is the contract a real Atlas cluster enforces.


# 10. Shutdown closes the client -------------------------------------------------


def test_shutdown_closes_mongo_client(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    with TestClient(app):
        real_client = app.state.services.mongo_client
        assert real_client is not None
    with mock.patch.object(type(real_client), "close", autospec=True) as spy_close:
        app2 = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
        with TestClient(app2):
            pass
        # One client was created for app2's lifespan and closed on shutdown.
        assert spy_close.call_count == 1


def test_shutdown_with_active_pollers_waits_for_loops_and_closes_once(mongo_client, monkeypatch):
    import asyncio
    import time

    from nomecontroles_api.services.camera_ingestion import CameraIngestionService
    from nomecontroles_api.services.ingestion import IngestionService
    from nomecontroles_api.services.radar_ingestion import RadarIngestionService

    started: list[str] = []
    finished: list[str] = []

    async def fake_run_periodic(self, interval_seconds, stop_event=None):
        started.append(type(self).__name__)
        try:
            # Mirror the real loops: wake on stop_event, never hang shutdown.
            if stop_event is not None:
                await stop_event.wait()
            else:
                await asyncio.Event().wait()
        finally:
            finished.append(type(self).__name__)

    monkeypatch.setattr(IngestionService, "run_periodic", fake_run_periodic)
    monkeypatch.setattr(CameraIngestionService, "run_periodic", fake_run_periodic)
    monkeypatch.setattr(RadarIngestionService, "run_periodic", fake_run_periodic)

    app = create_app(
        _settings(
            MONGODB_URI="mongodb://testhost:27017/db",
            DGT_INCIDENTS_POLL_INTERVAL_SECONDS=30,
            DGT_CAMERAS_POLL_INTERVAL_SECONDS=30,
            DGT_RADARS_POLL_INTERVAL_SECONDS=30,
        )
    )
    with mock.patch.object(mongomock.MongoClient, "close", autospec=True) as spy_close:
        # No exception (in particular no CancelledError) may escape shutdown.
        with TestClient(app):
            deadline = time.time() + 10
            while len(started) < 3 and time.time() < deadline:
                time.sleep(0.05)
            assert sorted(started) == ["CameraIngestionService", "IngestionService", "RadarIngestionService"]
        assert sorted(finished) == ["CameraIngestionService", "IngestionService", "RadarIngestionService"]
        assert spy_close.call_count == 1


def test_partial_construction_closes_client_once_and_reraises(mongo_client, monkeypatch):
    real_factory = mongo_module.create_mongo_client
    created = []

    def factory(uri):
        client = real_factory(uri)
        created.append(client)
        return client

    monkeypatch.setattr(mongo_module, "create_mongo_client", factory)
    # Fail after the connection succeeded (e.g. index creation).
    monkeypatch.setattr(
        mongo_module.MongoIncidentRepository,
        "ensure_indexes",
        lambda self: (_ for _ in ()).throw(ValueError("idx boom")),
    )
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    # Creating the app alone opens no connections; the client appears at startup.
    assert created == []
    with mock.patch.object(mongomock.MongoClient, "close", autospec=True) as spy_close:
        with pytest.raises(ValueError, match="idx boom"):
            with TestClient(app):
                pass
        assert len(created) == 1
        # Exactly one close for the single partially built client.
        assert spy_close.call_count == 1


def test_adapter_construction_failure_closes_client_once_and_reraises(mongo_client, monkeypatch, caplog):
    """A failure while building adapters/services (after wiring) must close the
    single shared client exactly once and propagate the original error."""
    import logging

    import nomecontroles_api.api.app as app_module

    real_factory = mongo_module.create_mongo_client
    created = []

    def factory(uri):
        client = real_factory(uri)
        created.append(client)
        return client

    monkeypatch.setattr(mongo_module, "create_mongo_client", factory)

    def boom(*args, **kwargs):
        raise RuntimeError("adapter init exploded")

    monkeypatch.setattr(app_module, "DGTCameraAdapter", boom)

    app = create_app(
        _settings(
            MONGODB_URI="mongodb://user:S3cr3t@example.mongo.test:27017/db",
            MONGODB_DATABASE="testdb",
        )
    )
    assert created == []
    with mock.patch.object(mongomock.MongoClient, "close", autospec=True) as spy_close:
        with caplog.at_level(logging.WARNING):
            with pytest.raises(RuntimeError, match="adapter init exploded") as exc_info:
                with TestClient(app):
                    pass
        # One client was created at startup and closed exactly once.
        assert len(created) == 1
        assert spy_close.call_count == 1
    # The original error propagates unmasked (not converted to unreachable).
    assert "Cannot reach MongoDB" not in str(exc_info.value)
    for rec in caplog.records:
        assert "S3cr3t" not in rec.getMessage()
        assert "mongodb://" not in rec.getMessage()


def test_shutdown_without_mongo_is_noop():
    app = create_app(_settings())
    assert app.state.services is None
    with TestClient(app) as client:
        res = client.get("/health")
        assert res.status_code == 200


# 11. Recovery across restarts ---------------------------------------------------


def test_data_survives_app_restart(mongo_client):
    app1 = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    with TestClient(app1):
        _seed_cameras(app1.state.services.camera_repo)

    # A second app instance over the same database (simulates a restart).
    app2 = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    with TestClient(app2):
        items, total = app2.state.services.camera_repo.list_cameras(limit=10, offset=0)
        assert total == 3
        assert {c.id for c in items} == {"dgtcam:0", "dgtcam:1", "dgtcam:2"}


# 12. Ingestion guarantees hold on the mongo backend ------------------------------


def test_ingestion_guarantees_on_mongo(mongo_client):
    from nomecontroles_api.adapters.dgt_cameras import DGTCameraAdapter

    sample = open("tests/fixtures/dgt_cameras_sample.xml", "rb").read()

    class FakeAdapter(DGTCameraAdapter):
        def __init__(self, payloads):
            super().__init__(url="https://example.test/camaras.xml")
            self._payloads = list(payloads)

        def fetch_xml(self) -> bytes:
            item = self._payloads.pop(0)
            if isinstance(item, Exception):
                raise item
            return item

    db = mongo_client[TEST_DB]
    svc = CameraIngestionService(
        camera_repo=MongoCameraRepository(db),
        source_status_repo=MongoSourceStatusRepository(db),
        adapter=FakeAdapter([sample, sample]),
        stale_after_seconds=7200,
    )
    first = svc.run_dgt_cameras_once()
    assert first.lastRunStatus == "ok"
    # Same feed twice: updates, never duplicates.
    second = svc.run_dgt_cameras_once()
    assert second.lastRunStatus == "ok"
    _items, total = svc.camera_repo.list_cameras(limit=10, offset=0)
    assert total == 3
