from __future__ import annotations

from datetime import datetime, timezone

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
    assert isinstance(app.state.incident_repo, InMemoryIncidentRepository)
    assert isinstance(app.state.camera_repo, InMemoryCameraRepository)
    assert isinstance(app.state.source_status_repo, InMemorySourceStatusRepository)
    assert app.state.mongo_client is None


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
    assert seen["uri"] == "mongodb://testhost:27017/db"
    assert isinstance(app.state.incident_repo, MongoIncidentRepository)
    assert isinstance(app.state.camera_repo, MongoCameraRepository)
    assert isinstance(app.state.source_status_repo, MongoSourceStatusRepository)
    assert app.state.mongo_client is not None


# 3. No silent fallback ------------------------------------------------------


class _FailingClient:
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
        pass


def test_unreachable_mongo_fails_fast_without_secrets(monkeypatch):
    monkeypatch.setattr(mongo_module, "create_mongo_client", _FailingClient)
    uri = "mongodb://secretuser:S3cr3t@example.mongo.test:27017/db"
    with pytest.raises(RuntimeError) as exc:
        create_app(_settings(MONGODB_URI=uri))
    message = str(exc.value)
    assert "example.mongo.test" in message  # host only, for diagnostics
    assert "secretuser" not in message
    assert "S3cr3t" not in message
    assert "mongodb://" not in message


def test_production_without_uri_refuses_memory():
    with pytest.raises(RuntimeError, match="MONGODB_URI is required"):
        create_app(_settings(APP_ENV="production", MONGODB_URI=""))


# 4. Indexes -----------------------------------------------------------------


def test_mongo_indexes_created(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    db = app.state.mongo_client[TEST_DB]

    cam_indexes = db["cameras"].index_information()
    assert any(
        info.get("unique") and ("source.name", 1) in info["key"] and ("sourceId", 1) in info["key"]
        for info in cam_indexes.values()
    ), cam_indexes
    assert any(("geometry", "2dsphere") in info["key"] for info in cam_indexes.values()), cam_indexes

    inc_indexes = db["incidents"].index_information()
    assert any(info.get("unique") for info in inc_indexes.values()), inc_indexes
    assert any(("geometry", "2dsphere") in info["key"] for info in inc_indexes.values()), inc_indexes

    status_indexes = db["source_status"].index_information()
    assert any(info.get("unique") for info in status_indexes.values()), status_indexes


# 5-6. Idempotent upserts ----------------------------------------------------


def test_camera_upsert_idempotent_on_mongo(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    repo = app.state.camera_repo
    _seed_cameras_memory(repo)
    _seed_cameras_memory(repo)
    _items, total = repo.list_cameras(limit=10, offset=0)
    assert total == 3


def _seed_cameras_memory(repo):
    now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
    roads = ["A-62", "A-62", "AP-6"]
    for i in range(3):
        repo.upsert_cameras(
            CAM_SOURCE_KEY,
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


def test_incident_upsert_idempotent_on_mongo(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    repo = app.state.incident_repo
    _seed_incidents(repo)
    _seed_incidents(repo)
    _items, total = repo.list_incidents(limit=10, offset=0)
    assert total == 1


# 7. Source status persistence -----------------------------------------------


def test_source_status_persists(mongo_client):
    from nomecontroles_api.domain.models import SourceStatus

    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
    app.state.source_status_repo.upsert(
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
    stored = app.state.source_status_repo.get(CAM_SOURCE_KEY)
    assert stored is not None
    assert stored.lastRunStatus == "ok"
    assert stored.lastSuccessAt == now
    assert [s.sourceKey for s in app.state.source_status_repo.list()] == [CAM_SOURCE_KEY]


# 8. Pagination and filters ---------------------------------------------------


def test_pagination_and_filters_on_mongo(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    _seed_cameras_memory(app.state.camera_repo)

    _items, total = app.state.camera_repo.list_cameras(road="A-62")
    assert total == 2
    _items, total = app.state.camera_repo.list_cameras(road="a-62", province="burgos")
    assert total == 2
    page1, total = app.state.camera_repo.list_cameras(limit=2, offset=0)
    page2, _total2 = app.state.camera_repo.list_cameras(limit=2, offset=2)
    assert total == 3
    assert {c.sourceId for c in page1} | {c.sourceId for c in page2} == {"0", "1", "2"}


# 9. GeoJSON storage ------------------------------------------------------------


def test_geometries_stored_as_valid_geojson(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    _seed_cameras_memory(app.state.camera_repo)
    db = app.state.mongo_client[TEST_DB]
    docs = list(db["cameras"].find({}))
    assert len(docs) == 3
    for doc in docs:
        geom = doc["geometry"]
        assert geom["type"] == "Point"
        lng, lat = geom["coordinates"]
        assert -180 <= lng <= 180 and -90 <= lat <= 90
    # Full $near execution requires a real server; the 2dsphere index
    # declaration above is the contract a real Atlas cluster enforces.


# 10. Shutdown closes the client ----------------------------------------------


def test_shutdown_closes_mongo_client(mongo_client):
    app = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    calls: list = []
    real_close = app.state.mongo_client.close
    import unittest.mock as _mock

    with _mock.patch.object(app.state.mongo_client, "close", autospec=True) as spy_close:
        # close() is invoked with no arguments.
        with TestClient(app):
            pass
    spy_close.assert_called_once_with()
    # Sanity: the spied object really is the shared client.
    assert app.state.mongo_client is not None


def test_shutdown_without_mongo_is_noop():
    app = create_app(_settings())
    assert app.state.mongo_client is None
    with TestClient(app):
        res = TestClient(app).get("/health")
        assert res.status_code == 200


# 11. Recovery across restarts -------------------------------------------------


def test_data_survives_app_restart(mongo_client):
    from nomecontroles_api.api.app import Services

    app1 = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    _seed_cameras_memory(app1.state.camera_repo)
    assert isinstance(app1.state, object)

    # A second app instance over the same database (simulates a restart).
    app2 = create_app(_settings(MONGODB_URI="mongodb://testhost:27017/db"))
    items, total = app2.state.camera_repo.list_cameras(limit=10, offset=0)
    assert total == 3
    assert {c.id for c in items} == {"dgtcam:0", "dgtcam:1", "dgtcam:2"}


# 12. Ingestion guarantees hold on the mongo backend ---------------------------


def test_ingestion_guarantees_on_mongo(mongo_client):
    from nomecontroles_api.adapters.dgt_cameras import DGTCameraAdapter
    from nomecontroles_api.services.camera_ingestion import CameraIngestionService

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
