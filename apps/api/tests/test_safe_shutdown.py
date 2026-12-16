"""Regression tests: cooperative lifespan shutdown vs worker-thread ingestion.

Both ingestion services run their blocking cycle inside ``asyncio.to_thread``.
Cancelling the asyncio task does NOT stop that worker thread, so the old
shutdown (cancel + gather + close) could close MongoDB while a thread was
still writing. The lifespan now sets ``stop_event`` and gathers without
cancelling: an in-flight cycle finishes first, an idle loop wakes at once.

These tests prove the real event ordering (not just that gather was called):
while a worker thread is blocked inside an ingestion, the MongoDB client
must NOT be closed; only after the thread finishes may the client close.
No test here touches the network: adapters are blocked/failing fakes and
MongoDB is a recording fake.
"""

from __future__ import annotations

import asyncio
import threading

from nomecontroles_api.adapters.dgt_cameras import DGTCameraAdapter
from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import SourceStatus
from nomecontroles_api.repositories.memory import (
    InMemoryCameraRepository,
    InMemorySourceStatusRepository,
)


class FakeCollection:
    def create_index(self, *args, **kwargs):
        return "fake_idx"


class FakeDB(dict):
    def __missing__(self, key):
        col = FakeCollection()
        self[key] = col
        return col


class FakeClient:
    """Recording stand-in for pymongo.MongoClient (ping + close only)."""

    def __init__(self, events: list[str]):
        self._events = events
        self.closed = False

    @property
    def admin(self):
        return self

    def command(self, *args, **kwargs):
        return {"ok": 1}

    def __getitem__(self, name):
        return FakeDB()

    def close(self):
        self.closed = True
        self._events.append("mongo_closed")


def _ok_status(source_key: str) -> SourceStatus:
    return SourceStatus(
        sourceKey=source_key,
        name="test",
        url="https://example.test",
        freshness="unavailable",
        staleAfterSeconds=300,
        lastRunStatus="ok",
    )


def _wait_set(event: threading.Event, timeout: float = 30.0) -> None:
    for _ in range(int(timeout / 0.05)):
        if event.is_set():
            return
        import time

        time.sleep(0.05)
    raise AssertionError("timed out waiting for worker thread")


async def _await_set(event: threading.Event, timeout: float = 30.0) -> None:
    await asyncio.to_thread(_wait_set, event, timeout)


def _make_app(monkeypatch, client, **overrides):
    import nomecontroles_api.repositories.mongo as mongo_module

    monkeypatch.setattr(mongo_module, "create_mongo_client", lambda uri: client)
    base = dict(
        _env_file=None,
        APP_ENV="test",
        MONGODB_URI="mongodb://testhost:27017/db",
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
    )
    base.update(overrides)
    return create_app(Settings(**base))


def test_shutdown_waits_for_inflight_incident_ingestion(monkeypatch):
    """MongoDB must NOT close while an incidents worker thread is blocked."""
    from nomecontroles_api.services.ingestion import IngestionService

    events: list[str] = []
    client = FakeClient(events)
    entered = threading.Event()
    release = threading.Event()

    def blocking_once(self):
        entered.set()
        assert release.wait(timeout=30), "worker thread stuck: release never set"
        events.append("ingest_done")
        return _ok_status("dgt_incidents_v37")

    monkeypatch.setattr(IngestionService, "run_dgt_incidents_once", blocking_once)
    app = _make_app(monkeypatch, client, DGT_INCIDENTS_POLL_INTERVAL_SECONDS=30)

    async def scenario():
        ctx = app.router.lifespan_context(app)
        await ctx.__aenter__()
        await _await_set(entered)
        await asyncio.sleep(0.3)  # settle inside the blocking fetch
        shutdown = asyncio.create_task(ctx.__aexit__(None, None, None))
        await asyncio.sleep(0.5)  # shutdown proceeds: stop set, gather pending
        assert not client.closed
        assert events == [], f"nothing may finish before release: {events}"
        release.set()
        await asyncio.wait_for(shutdown, timeout=30)
        assert events == ["ingest_done", "mongo_closed"]
        assert client.closed
        orphans = [t for t in asyncio.all_tasks() if t is not asyncio.current_task() and not t.done()]
        assert orphans == []

    asyncio.run(scenario())


def test_shutdown_waits_for_both_sources_when_busy(monkeypatch):
    """Same guarantee with incidents AND cameras blocked simultaneously."""
    from nomecontroles_api.services.camera_ingestion import CameraIngestionService
    from nomecontroles_api.services.ingestion import IngestionService

    events: list[str] = []
    client = FakeClient(events)
    entered_inc = threading.Event()
    entered_cam = threading.Event()
    release = threading.Event()

    def blocking_incidents(self):
        entered_inc.set()
        assert release.wait(timeout=30)
        events.append("ingest_done:incidents")
        return _ok_status("dgt_incidents_v37")

    def blocking_cameras(self):
        entered_cam.set()
        assert release.wait(timeout=30)
        events.append("ingest_done:cameras")
        return _ok_status("dgt_cameras_v37")

    monkeypatch.setattr(IngestionService, "run_dgt_incidents_once", blocking_incidents)
    monkeypatch.setattr(CameraIngestionService, "run_dgt_cameras_once", blocking_cameras)
    app = _make_app(
        monkeypatch,
        client,
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=30,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=30,
    )

    async def scenario():
        ctx = app.router.lifespan_context(app)
        await ctx.__aenter__()
        await _await_set(entered_inc)
        await _await_set(entered_cam)
        await asyncio.sleep(0.3)
        shutdown = asyncio.create_task(ctx.__aexit__(None, None, None))
        await asyncio.sleep(0.5)
        assert not client.closed
        assert events == []
        release.set()
        await asyncio.wait_for(shutdown, timeout=30)
        assert client.closed
        assert events[-1] == "mongo_closed" and len(events) == 3
        assert sorted(events[:2]) == ["ingest_done:cameras", "ingest_done:incidents"]
        orphans = [t for t in asyncio.all_tasks() if t is not asyncio.current_task() and not t.done()]
        assert orphans == []

    asyncio.run(scenario())


def test_shutdown_with_idle_loops_closes_promptly(monkeypatch):
    """No active ingestion: shutdown wakes the waiting loops and closes."""
    import time

    from nomecontroles_api.services.camera_ingestion import CameraIngestionService
    from nomecontroles_api.services.ingestion import IngestionService

    events: list[str] = []
    client = FakeClient(events)
    monkeypatch.setattr(
        IngestionService,
        "run_dgt_incidents_once",
        lambda self: _ok_status("dgt_incidents_v37"),
    )
    monkeypatch.setattr(
        CameraIngestionService,
        "run_dgt_cameras_once",
        lambda self: _ok_status("dgt_cameras_v37"),
    )
    app = _make_app(
        monkeypatch,
        client,
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=30,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=30,
    )

    async def scenario():
        ctx = app.router.lifespan_context(app)
        await ctx.__aenter__()
        await asyncio.sleep(0.5)  # first cycles done, loops now waiting
        await asyncio.wait_for(ctx.__aexit__(None, None, None), timeout=10)
        assert client.closed
        orphans = [t for t in asyncio.all_tasks() if t is not asyncio.current_task() and not t.done()]
        assert orphans == []

    started = time.monotonic()
    asyncio.run(scenario())
    assert time.monotonic() - started < 10


def test_loop_recovers_and_continues_after_ingestion_error(monkeypatch):
    """A failing cycle records an error status and the loop keeps polling."""
    import time

    class AlwaysFailAdapter(DGTCameraAdapter):
        def __init__(self):
            super().__init__(url="https://example.test/camaras.xml")
            self.calls = 0

        def fetch_xml(self):
            self.calls += 1
            raise TimeoutError("boom")

    from nomecontroles_api.services.camera_ingestion import CameraIngestionService

    adapter = AlwaysFailAdapter()
    svc = CameraIngestionService(
        camera_repo=InMemoryCameraRepository(),
        source_status_repo=InMemorySourceStatusRepository(),
        adapter=adapter,
        stale_after_seconds=300,
    )

    async def main():
        stop = asyncio.Event()

        async def watcher():
            # Each error cycle makes 3 fetch attempts: 6 calls means two
            # full cycles completed, i.e. the loop kept polling after error.
            for _ in range(1200):
                if adapter.calls >= 6:
                    stop.set()
                    return
                await asyncio.sleep(0.05)

        task = asyncio.create_task(svc.run_periodic(10, stop_event=stop))
        await asyncio.wait_for(asyncio.gather(task, watcher()), timeout=90)

    started = time.monotonic()
    asyncio.run(main())
    assert time.monotonic() - started < 90
    assert adapter.calls >= 6
    stored = svc.source_status_repo.get("dgt_cameras_v37")
    assert stored is not None
    assert stored.lastRunStatus == "error"
    assert stored.lastSuccessAt is None
