from __future__ import annotations

from datetime import datetime, timezone

import httpx

from nomecontroles_api.adapters.dgt_cameras import DGTCameraAdapter
from nomecontroles_api.repositories.memory import InMemoryCameraRepository, InMemorySourceStatusRepository
from nomecontroles_api.services.camera_ingestion import CameraIngestionService


SAMPLE = open("tests/fixtures/dgt_cameras_sample.xml", "rb").read()


class FakeAdapter(DGTCameraAdapter):
    def __init__(self, payloads: list[bytes | Exception]):
        super().__init__(url="https://example.test/camaras.xml")
        self._payloads = list(payloads)
        self.calls = 0

    def fetch_xml(self) -> bytes:
        self.calls += 1
        item = self._payloads.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def make_service(payloads: list[bytes | Exception]):
    camera_repo = InMemoryCameraRepository()
    status_repo = InMemorySourceStatusRepository()
    adapter = FakeAdapter(payloads)
    svc = CameraIngestionService(
        camera_repo=camera_repo,
        source_status_repo=status_repo,
        adapter=adapter,
        stale_after_seconds=300,
    )
    return svc, camera_repo, status_repo, adapter


def test_camera_ingestion_upserts_and_updates():
    svc, camera_repo, _status_repo, _ = make_service([SAMPLE, SAMPLE])
    s1 = svc.run_dgt_cameras_once()
    assert s1.lastRunStatus == "ok"
    assert s1.lastRecordCount == 3

    items, total = camera_repo.list_cameras(limit=10, offset=0)
    assert total == 3

    s2 = svc.run_dgt_cameras_once()
    assert s2.lastRunStatus == "ok"
    _items2, total2 = camera_repo.list_cameras(limit=10, offset=0)
    assert total2 == 3
    assert {i.id for i in items} == {i.id for i in _items2}


def test_camera_ingestion_does_not_delete_missing_on_partial_publication():
    """A valid but partial catalog must NOT delete cameras missing from it."""
    xml = SAMPLE.decode("utf-8")
    end_first = xml.index("</ns2:device>") + len("</ns2:device>")
    trimmed = xml[:end_first] + "\n</d2:payload>"
    svc, camera_repo, _status_repo, _ = make_service([SAMPLE, trimmed.encode("utf-8")])

    svc.run_dgt_cameras_once()
    _, total = camera_repo.list_cameras(limit=10, offset=0)
    assert total == 3

    svc.run_dgt_cameras_once()
    _, total2 = camera_repo.list_cameras(limit=10, offset=0)
    assert total2 == 3


def test_camera_ingestion_failure_keeps_previous_and_reports_safe_error():
    timeout_exc = httpx.TimeoutException("timeout")
    svc, camera_repo, status_repo, adapter = make_service([SAMPLE, timeout_exc, timeout_exc, timeout_exc])
    ok_status = svc.run_dgt_cameras_once()
    assert ok_status.lastRunStatus == "ok"

    err_status = svc.run_dgt_cameras_once()
    assert err_status.lastRunStatus == "error"
    assert err_status.lastError == "timeout"
    assert adapter.calls == 1 + 3

    # Existing cameras are preserved.
    _, total = camera_repo.list_cameras(limit=10, offset=0)
    assert total == 3
    stored = status_repo.get("dgt_cameras_v37")
    assert stored is not None
    assert stored.lastRunStatus == "error"


def test_fresh_camera_is_live_and_ages_past_threshold():
    from datetime import timedelta

    from nomecontroles_api.domain.models import compute_freshness

    now = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)
    assert compute_freshness(last_success_at=now, stale_after_seconds=7200, now=now) == "live"
    within = now - timedelta(hours=1, minutes=59)
    assert compute_freshness(last_success_at=within, stale_after_seconds=7200, now=now) == "live"
    over = now - timedelta(hours=2, minutes=1)
    assert compute_freshness(last_success_at=over, stale_after_seconds=7200, now=now) == "stale"
    assert compute_freshness(last_success_at=None, stale_after_seconds=7200, now=now) == "unavailable"


def test_failed_ingest_preserves_last_successful_observation():
    svc, _repo, status_repo, _adapter = make_service([SAMPLE, TimeoutError("boom"), TimeoutError("boom"), TimeoutError("boom")])
    ok_status = svc.run_dgt_cameras_once()
    assert ok_status.lastRunStatus == "ok"
    assert ok_status.lastSuccessAt is not None
    assert ok_status.freshness == "live"

    err_status = svc.run_dgt_cameras_once()
    assert err_status.lastRunStatus == "error"
    # observedAt must NOT be refreshed by the failed run.
    assert err_status.lastSuccessAt == ok_status.lastSuccessAt
    stored = status_repo.get("dgt_cameras_v37")
    assert stored is not None
    assert stored.lastSuccessAt == ok_status.lastSuccessAt


def test_camera_periodic_runs_cycle_off_event_loop_and_stops(monkeypatch):
    """The camera loop must delegate the blocking fetch to a worker thread
    (a catalogue fetch with retries can take ~1 min) and exit on stop."""
    import asyncio

    from nomecontroles_api.domain.models import SourceStatus

    svc, _repo, _status, _adapter = make_service([SAMPLE])
    delegated = {"to_thread": False, "once_calls": 0}

    real_to_thread = asyncio.to_thread

    async def fake_to_thread(fn, /, *args, **kwargs):
        delegated["to_thread"] = True
        return await real_to_thread(fn, *args, **kwargs)

    def counting_once():
        delegated["once_calls"] += 1
        return SourceStatus(
            sourceKey="dgt_cameras_v37",
            name="test",
            url="https://example.test",
            freshness="unavailable",
            staleAfterSeconds=300,
            lastRunStatus="ok",
        )

    monkeypatch.setattr(asyncio, "to_thread", fake_to_thread)
    monkeypatch.setattr(svc, "run_dgt_cameras_once", counting_once)

    async def main():
        stop = asyncio.Event()

        async def stop_soon():
            await asyncio.sleep(0.05)
            stop.set()

        task = asyncio.create_task(svc.run_periodic(60, stop_event=stop))
        await stop_soon()
        await asyncio.wait_for(task, timeout=5)

    asyncio.run(main())
    assert delegated["to_thread"] is True
    assert delegated["once_calls"] >= 1
