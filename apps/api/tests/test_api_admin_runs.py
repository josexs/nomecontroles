from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone

import mongomock
import pytest
from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.admin_auth import hash_password
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import Incident, IngestionRun, SourceRef
from nomecontroles_api.repositories.memory import InMemoryIngestionRunRepository
from nomecontroles_api.repositories.mongo import MongoIngestionRunRepository
from nomecontroles_api.services.ingestion import AlreadyRunningError

TEST_PASSWORD = secrets.token_urlsafe(24)
PASSWORD_HASH = hash_password(TEST_PASSWORD)

INCIDENTS = "dgt_incidents_v37"
CAMERAS = "dgt_cameras_v37"
RADARS = "dgt_radars_v1"

NOW = datetime(2026, 12, 14, 12, 0, tzinfo=timezone.utc)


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
        ADMIN_INGEST_ENABLED=True,
    )
    base.update(overrides)
    return create_app(Settings(**base))


def _login(client: TestClient):
    res = client.post(
        "/api/v1/admin/login",
        json={"username": "admin", "password": TEST_PASSWORD},
    )
    assert res.status_code == 200
    return res


def _run(i: int, source: str = INCIDENTS, status: str = "ok", age_hours: int = 0) -> IngestionRun:
    started = NOW - timedelta(hours=age_hours)
    return IngestionRun(
        id=f"run-{source}-{i}",
        sourceKey=source,
        sourceName=f"name-{source}",
        trigger="scheduled" if i % 2 == 0 else "manual",
        startedAt=started,
        finishedAt=started + timedelta(seconds=5) if status != "running" else None,
        durationMs=5000 if status != "running" else None,
        status=status,  # type: ignore[arg-type]
        recordsProcessed=10 if status == "ok" else None,
        recordsInserted=2 if status == "ok" else None,
        recordsUpdated=8 if status == "ok" else None,
        error="timeout" if status == "error" else None,
    )


class _StubAdapter:
    def __init__(self, records=None, exc=None):
        self.records = records if records is not None else []
        self.exc = exc
        self.calls = 0

    def fetch_and_parse(self, *, observed_at=None):
        self.calls += 1
        if self.exc is not None:
            raise self.exc
        return self.records


def _incident(i: int) -> Incident:
    return Incident(
        id=f"dgt:{i}",
        sourceId=f"sit:1:rec:{i}",
        road="A-6",
        title="Obras",
        source=SourceRef(name="DGT incidents", kind="official"),
        observedAt=NOW,
        raw={"sourceKey": INCIDENTS},
    )


# --- auth -------------------------------------------------------------------


def test_runs_endpoints_reject_anonymous():
    app = _make_app()
    with TestClient(app) as client:
        assert client.get("/api/v1/admin/runs").status_code == 401
        assert client.get("/api/v1/admin/runs/abc").status_code == 401
        assert client.post(f"/api/v1/admin/ingest/{INCIDENTS}").status_code == 401


# --- history ----------------------------------------------------------------


def test_list_empty_and_detail_missing():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        res = client.get("/api/v1/admin/runs")
        assert res.status_code == 200
        assert res.json()["data"] == []
        assert res.json()["meta"]["total"] == 0
        assert client.get("/api/v1/admin/runs/does-not-exist").status_code == 404
        assert client.get("/api/v1/admin/runs/" + "x" * 200).status_code == 404


def test_list_order_pagination_and_filters():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        repo = client.app.state.services.run_repo
        # Newest (age 0) to oldest (age 4), mixed sources/statuses.
        repo.save_run(_run(1, INCIDENTS, "ok", age_hours=2))
        repo.save_run(_run(2, CAMERAS, "error", age_hours=0))
        repo.save_run(_run(3, INCIDENTS, "ok", age_hours=4))
        repo.save_run(_run(4, RADARS, "running", age_hours=1))
        repo.save_run(_run(5, CAMERAS, "ok", age_hours=3))

        res = client.get("/api/v1/admin/runs")
        ids = [r["id"] for r in res.json()["data"]]
        assert ids == ["run-dgt_cameras_v37-2", "run-dgt_radars_v1-4", "run-dgt_incidents_v37-1", "run-dgt_cameras_v37-5", "run-dgt_incidents_v37-3"]
        assert res.json()["meta"] == {
            "generatedAt": res.json()["meta"]["generatedAt"],
            "total": 5,
            "limit": 20,
            "offset": 0,
        }

        res = client.get("/api/v1/admin/runs", params={"limit": 2, "offset": 1})
        assert [r["id"] for r in res.json()["data"]] == ["run-dgt_radars_v1-4", "run-dgt_incidents_v37-1"]
        assert res.json()["meta"]["total"] == 5

        res = client.get("/api/v1/admin/runs", params={"source": INCIDENTS})
        assert {r["sourceKey"] for r in res.json()["data"]} == {INCIDENTS}
        assert res.json()["meta"]["total"] == 2

        res = client.get("/api/v1/admin/runs", params={"status": "ok"})
        assert res.json()["meta"]["total"] == 3

        res = client.get("/api/v1/admin/runs", params={"source": "no-such-source"})
        assert res.json()["data"] == [] and res.json()["meta"]["total"] == 0

        res = client.get("/api/v1/admin/runs", params={"status": "bogus"})
        assert res.status_code == 422


def test_detail_returns_persisted_record():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        client.app.state.services.run_repo.save_run(_run(1, INCIDENTS, "ok"))
        res = client.get("/api/v1/admin/runs/run-dgt_incidents_v37-1")
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["sourceKey"] == INCIDENTS
        assert data["status"] == "ok"
        assert data["trigger"] == "manual"
        assert data["recordsProcessed"] == 10
        assert data["recordsInserted"] == 2
        assert data["recordsUpdated"] == 8
        assert data["durationMs"] == 5000
        assert "startedAt" in data and "finishedAt" in data


def test_mongo_run_repository_contract():
    db = mongomock.MongoClient()["testdb"]
    repo = MongoIngestionRunRepository(db)
    repo.ensure_indexes()
    repo.save_run(_run(1, INCIDENTS, "ok", age_hours=1))
    run = _run(1, INCIDENTS, "ok", age_hours=1)
    run.status = "error"
    run.error = "timeout"
    repo.save_run(run)  # upsert by id replaces
    assert repo.get_run(run.id).status == "error"
    repo.save_run(_run(2, CAMERAS, "ok", age_hours=0))
    page, total = repo.list_runs(limit=10, offset=0)
    assert total == 2
    assert [r.id for r in page] == ["run-dgt_cameras_v37-2", "run-dgt_incidents_v37-1"]
    page, total = repo.list_runs(source=CAMERAS)
    assert total == 1 and page[0].sourceKey == CAMERAS
    page, total = repo.list_runs(status="error")
    assert total == 1 and page[0].status == "error"
    assert repo.get_run("missing") is None


# --- manual trigger ----------------------------------------------------------


def test_trigger_success_records_manual_run():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        services = client.app.state.services
        services.ingestion.adapter = _StubAdapter([_incident(1), _incident(2)])
        res = client.post(f"/api/v1/admin/ingest/{INCIDENTS}")
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["sourceKey"] == INCIDENTS
        assert data["status"] == "ok"
        assert data["trigger"] == "manual"
        assert data["recordsProcessed"] == 2
        assert data["recordsInserted"] == 2
        assert data["recordsUpdated"] == 0
        assert data["finishedAt"] is not None and data["durationMs"] is not None
        # Visible in history and reflected in source status.
        assert client.get("/api/v1/admin/runs").json()["meta"]["total"] == 1
        from_fastapi = client.get("/api/v1/status").json()["data"]["sources"]
        incidents = next(s for s in from_fastapi if s["sourceKey"] == INCIDENTS)
        assert incidents["lastRunStatus"] == "ok"


def test_trigger_other_sources_smoke():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        services = client.app.state.services
        services.camera_ingestion.adapter = _StubAdapter([])
        services.radar_ingestion.adapter = _StubAdapter([])
        for source in (CAMERAS, RADARS):
            res = client.post(f"/api/v1/admin/ingest/{source}")
            assert res.status_code == 200, source
            assert res.json()["data"]["trigger"] == "manual"
        assert client.get("/api/v1/admin/runs").json()["meta"]["total"] == 2


def test_trigger_failure_records_error_without_leak():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        services = client.app.state.services
        secret = "mongodb+srv://admin:s3cret@cluster"
        services.ingestion.adapter = _StubAdapter(exc=RuntimeError(secret))
        res = client.post(f"/api/v1/admin/ingest/{INCIDENTS}")
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["status"] == "error"
        assert data["finishedAt"] is not None
        assert secret not in res.text
        assert "s3cret" not in res.text
        # The error run is in history with a sanitized code.
        history = client.get("/api/v1/admin/runs").json()["data"]
        assert history[0]["error"] == "internal_error"


def test_trigger_unknown_source_rejected():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        res = client.post("/api/v1/admin/ingest/dgt-evil")
        assert res.status_code == 404
        assert client.get("/api/v1/admin/runs").json()["meta"]["total"] == 0


def test_trigger_rejected_when_manual_ingest_disabled():
    app = _make_app(ADMIN_INGEST_ENABLED=False)
    with TestClient(app) as client:
        _login(client)
        services = client.app.state.services
        services.ingestion.adapter = _StubAdapter([_incident(1)])
        res = client.post(f"/api/v1/admin/ingest/{INCIDENTS}")
        assert res.status_code == 403
        assert res.json()["error"]["message"] == "Manual ingestion is disabled"
        # No ingestion executed, no run recorded.
        assert services.ingestion.adapter.calls == 0
        assert client.get("/api/v1/admin/runs").json()["meta"]["total"] == 0


def test_trigger_concurrent_rejected_with_409():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        services = client.app.state.services
        services.ingestion.adapter = _StubAdapter([_incident(1)])
        assert services.ingestion._lock.acquire(blocking=False)
        try:
            res = client.post(f"/api/v1/admin/ingest/{INCIDENTS}")
            assert res.status_code == 409
            assert "already running" in res.text
            assert client.get("/api/v1/admin/runs").json()["meta"]["total"] == 0
        finally:
            services.ingestion._lock.release()
        # Lock free again: the same trigger succeeds.
        res = client.post(f"/api/v1/admin/ingest/{INCIDENTS}")
        assert res.status_code == 200


# --- run identity: never return a previous execution ------------------------


def _seed_old_run(client: TestClient) -> str:
    repo = client.app.state.services.run_repo
    old = _run(99, INCIDENTS, "ok")
    repo.save_run(old)
    return old.id


def test_trigger_never_returns_stale_run_when_recording_fails():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        old_id = _seed_old_run(client)
        services = client.app.state.services
        services.ingestion.adapter = _StubAdapter([_incident(1)])

        def _boom(run):
            raise RuntimeError("db down")

        services.run_repo.save_run = _boom  # type: ignore[method-assign]
        res = client.post(f"/api/v1/admin/ingest/{INCIDENTS}")
        # Ingestion executed; must not return a stale previous run and must not
        # claim the ingestion did not run.
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["id"] != old_id
        assert data["status"] == "ok"
        assert data["trigger"] == "manual"
        assert data["recordsProcessed"] == 1
        assert services.ingestion.adapter.calls == 1


def test_trigger_recovers_when_only_initial_save_fails():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        old_id = _seed_old_run(client)
        services = client.app.state.services
        services.ingestion.adapter = _StubAdapter([_incident(1), _incident(2)])
        real_save = services.run_repo.save_run
        calls: list[str] = []

        def _flaky_first(run):
            calls.append(run.id)
            if len(calls) == 1:
                raise RuntimeError("db down")
            return real_save(run)

        services.run_repo.save_run = _flaky_first  # type: ignore[method-assign]
        res = client.post(f"/api/v1/admin/ingest/{INCIDENTS}")
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["id"] != old_id
        assert data["status"] == "ok"
        assert data["trigger"] == "manual"
        assert data["recordsProcessed"] == 2
        # The exact new record is retrievable afterwards.
        assert client.get(f"/api/v1/admin/runs/{data['id']}").status_code == 200


def test_trigger_returns_running_record_when_only_final_save_fails():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        old_id = _seed_old_run(client)
        services = client.app.state.services
        services.ingestion.adapter = _StubAdapter([_incident(1)])
        real_save = services.run_repo.save_run
        calls: list[str] = []

        def _flaky_after_first(run):
            calls.append(run.id)
            if len(calls) > 1:
                raise RuntimeError("db down")
            return real_save(run)

        services.run_repo.save_run = _flaky_after_first  # type: ignore[method-assign]
        res = client.post(f"/api/v1/admin/ingest/{INCIDENTS}")
        # The ingestion executed; the API must return the truthful finalized
        # run (not a stale 'running' record) even if final persistence failed.
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["id"] != old_id
        assert data["status"] == "ok"
        assert data["finishedAt"] is not None
        assert data["recordsProcessed"] == 1
        assert services.ingestion.adapter.calls == 1


# --- legacy X-Admin-Key triggers ------------------------------------------------

LEGACY_PATHS = {
    INCIDENTS: ("/api/v1/admin/ingest/dgt-incidents", "ingestion"),
    CAMERAS: ("/api/v1/admin/ingest/dgt-cameras", "camera_ingestion"),
    RADARS: ("/api/v1/admin/ingest/dgt-radars", "radar_ingestion"),
}


def _make_legacy_app(**overrides):
    base = dict(ADMIN_INGEST_ENABLED=True, ADMIN_INGEST_KEY="secret")
    base.update(overrides)
    return _make_app(**base)


def _legacy_headers(key="secret"):
    return {"X-Admin-Key": key}


def test_legacy_triggers_reject_unknown_key_and_unconfigured():
    for source, (path, _attr) in LEGACY_PATHS.items():
        app = _make_legacy_app()
        with TestClient(app) as client:
            assert client.post(path, headers=_legacy_headers("wrong")).status_code == 403, source
            assert client.post(path).status_code == 403, source
    for source, (path, _attr) in LEGACY_PATHS.items():
        app = _make_app()  # trigger not configured
        with TestClient(app) as client:
            assert client.post(path, headers=_legacy_headers()).status_code == 404, source


def test_legacy_triggers_reject_concurrent_with_409():
    for source, (path, attr) in LEGACY_PATHS.items():
        app = _make_legacy_app()
        with TestClient(app) as client:
            service = getattr(client.app.state.services, attr)
            assert service._lock.acquire(blocking=False)
            try:
                res = client.post(path, headers=_legacy_headers())
                assert res.status_code == 409, source
                assert "already running" in res.text
            finally:
                service._lock.release()


def test_legacy_triggers_normal_execution_preserved():
    for source, (path, attr) in LEGACY_PATHS.items():
        app = _make_legacy_app()
        with TestClient(app) as client:
            _login(client)
            services = client.app.state.services
            adapter = _StubAdapter([])
            if source == INCIDENTS:
                services.ingestion.adapter = adapter
            elif source == CAMERAS:
                services.camera_ingestion.adapter = adapter
            else:
                services.radar_ingestion.adapter = adapter
            res = client.post(path, headers=_legacy_headers())
            assert res.status_code == 200, source
            assert res.json()["data"]["lastRunStatus"] == "ok"
            runs, total = services.run_repo.list_runs(source=source)
            assert total == 1, source
            assert runs[0].trigger == "manual"
            assert services.run_repo.get_run(runs[0].id) is not None


def test_service_contention_raises_and_loop_skips():
    import asyncio

    from nomecontroles_api.repositories.memory import (
        InMemoryIncidentRepository,
        InMemorySourceStatusRepository,
    )
    from nomecontroles_api.services.ingestion import IngestionService

    svc = IngestionService(
        incident_repo=InMemoryIncidentRepository(),
        source_status_repo=InMemorySourceStatusRepository(),
        adapter=_StubAdapter([_incident(1)]),
        run_repo=InMemoryIngestionRunRepository(),
    )
    assert svc._lock.acquire(blocking=False)
    try:
        with pytest.raises(AlreadyRunningError):
            svc.run_dgt_incidents_once(trigger="manual")
    finally:
        svc._lock.release()
    status = svc.run_dgt_incidents_once(trigger="manual")
    assert status.lastRunStatus == "ok"
    runs, total = svc.run_repo.list_runs()
    assert total == 1
    assert runs[0].trigger == "manual"
    assert runs[0].status == "ok"
    assert runs[0].recordsProcessed == 1

    async def _loop_once():
        stop = asyncio.Event()
        stop.set()  # set upfront: run one cycle (skipped, lock held), then exit
        await svc.run_periodic(10, stop_event=stop)

    # A contended loop cycle is skipped, never raised.
    assert svc._lock.acquire(blocking=False)
    try:
        asyncio.run(_loop_once())
    finally:
        svc._lock.release()


class _FailingRunRepo:
    """Wrap a run repo and fail selected save operations (simulates DB errors)."""

    def __init__(self, inner, *, fail_start: bool = False, fail_finish: bool = False):
        self.inner = inner
        self.fail_start = fail_start
        self.fail_finish = fail_finish
        self.saves = 0

    def save_run(self, run):
        self.saves += 1
        if self.fail_start and self.saves == 1:
            raise RuntimeError("db down on start")
        if self.fail_finish and run.status in ("ok", "error"):
            raise RuntimeError("db down on finish")
        return self.inner.save_run(run)

    def get_run(self, run_id):
        return self.inner.get_run(run_id)

    def list_runs(self, **kwargs):
        return self.inner.list_runs(**kwargs)


def test_trigger_returns_finalized_run_when_start_persistence_fails():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        services = client.app.state.services
        services.ingestion.adapter = _StubAdapter([_incident(1)])
        inner = services.run_repo
        services.run_repo = _FailingRunRepo(inner, fail_start=True, fail_finish=True)
        res = client.post(f"/api/v1/admin/ingest/{INCIDENTS}")
        # Ingestion executed; response must not claim it didn't run.
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["id"]
        assert data["sourceKey"] == INCIDENTS
        assert data["trigger"] == "manual"
        assert data["status"] == "ok"
        assert data["recordsProcessed"] == 1
        assert data["finishedAt"] is not None
        # The adapter was actually called (ingestion executed).
        assert services.ingestion.adapter.calls == 1


def test_trigger_returns_finalized_run_when_finish_persistence_fails():
    app = _make_app()
    with TestClient(app) as client:
        _login(client)
        services = client.app.state.services
        services.ingestion.adapter = _StubAdapter([_incident(1), _incident(2)])
        inner = services.run_repo
        services.run_repo = _FailingRunRepo(inner, fail_start=False, fail_finish=True)
        res = client.post(f"/api/v1/admin/ingest/{INCIDENTS}")
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["status"] == "ok"
        assert data["recordsProcessed"] == 2
        assert data["finishedAt"] is not None
        assert services.ingestion.adapter.calls == 1
        # Start record may exist as running in storage (final save failed), but
        # the API response must reflect the real finalized execution.
        stored = inner.get_run(data["id"])
        if stored is not None:
            assert stored.status in ("running", "ok", "error")
