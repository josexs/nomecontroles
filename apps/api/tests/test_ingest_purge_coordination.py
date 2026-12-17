from __future__ import annotations

import threading
from datetime import datetime, timedelta, timezone

from nomecontroles_api.adapters.dgt_datex2 import DGTDatex2IncidentAdapter
from nomecontroles_api.domain.models import Incident, SourceRef, SourceStatus
from nomecontroles_api.repositories.memory import (
    InMemoryIncidentRepository,
    InMemoryIngestionRunRepository,
    InMemorySourceStatusRepository,
)
from nomecontroles_api.services.ingestion import AlreadyRunningError, IngestionService
from nomecontroles_api.services.purge import IncidentPurgeService

NOW = datetime(2026, 12, 14, 12, 0, tzinfo=timezone.utc)
SOURCE = SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official")


def _incident(i: int, **overrides):
    base = dict(
        id=f"dgt:{i}",
        sourceId=f"sit:s:rec:{i}",
        road="A-6",
        title=f"Incidencia {i}",
        source=SOURCE,
        status="active",
        observedAt=NOW - timedelta(hours=49),
        raw={"sourceKey": "dgt_incidents_v37"},
    )
    base.update(overrides)
    return Incident(**base)


class BlockingAdapter(DGTDatex2IncidentAdapter):
    def __init__(self, *, started: threading.Event, release: threading.Event, result=None, error: Exception | None = None):
        # bypass parent init; we only override fetch_and_parse
        self.started = started
        self.release = release
        self.result = result or []
        self.error = error
        self.calls = 0

    def fetch_and_parse(self, *, observed_at=None):
        self.calls += 1
        self.started.set()
        assert self.release.wait(timeout=5), "release not signaled"
        if self.error:
            raise self.error
        return list(self.result)


class BlockingIncidentRepo(InMemoryIncidentRepository):
    def __init__(self, *, started: threading.Event | None = None, release: threading.Event | None = None, error: Exception | None = None):
        super().__init__()
        self.started = started
        self.release = release
        self.error = error
        self.purge_calls = 0

    def purge_incidents(self, **kwargs):
        self.purge_calls += 1
        if self.started:
            self.started.set()
        if self.release:
            assert self.release.wait(timeout=5), "release not signaled"
        if self.error:
            raise self.error
        return super().purge_incidents(**kwargs)


def _mark_source_ok(status_repo: InMemorySourceStatusRepository, *, last_success_at=None, last_error_at=None, last_run_status="ok", stale_after_seconds=1200):
    status_repo.upsert(
        SourceStatus(
            sourceKey="dgt_incidents_v37",
            name="DGT incidents",
            kind="official",
            url="https://example.test",
            enabled=True,
            lastSuccessAt=last_success_at or NOW,
            lastErrorAt=last_error_at,
            lastRunStatus=last_run_status,
            staleAfterSeconds=stale_after_seconds,
        )
    )


def _make_services(*, adapter=None, incident_repo=None, source_status_repo=None, coordination_lock=None, dry_run=False):
    lock = coordination_lock or threading.Lock()
    incident_repo = incident_repo or InMemoryIncidentRepository()
    source_status_repo = source_status_repo or InMemorySourceStatusRepository()
    run_repo = InMemoryIngestionRunRepository()
    ingestion = IngestionService(
        incident_repo=incident_repo,
        source_status_repo=source_status_repo,
        adapter=adapter or BlockingAdapter(started=threading.Event(), release=threading.Event(), result=[]),
        stale_after_seconds=1200,
        run_repo=run_repo,
        coordination_lock=lock,
    )
    purge = IncidentPurgeService(
        incident_repo=incident_repo,
        source_status_repo=source_status_repo,
        fresh_after_seconds=1200,
        unseen_retention_hours=48,
        resolved_retention_hours=48,
        batch_size=500,
        dry_run=dry_run,
        coordination_lock=lock,
    )
    return ingestion, purge, incident_repo, source_status_repo


def test_ingestion_active_skips_purge():
    started = threading.Event()
    release = threading.Event()
    adapter = BlockingAdapter(started=started, release=release, result=[])
    ingestion, purge, incident_repo, status_repo = _make_services(adapter=adapter)
    incident_repo.upsert_incidents("dgt_incidents_v37", [_incident(1)])
    _mark_source_ok(status_repo)

    results = {}
    def run_ingest():
        results["ingest"] = ingestion.run_dgt_incidents_once(trigger="manual")

    t = threading.Thread(target=run_ingest)
    t.start()
    assert started.wait(timeout=2), "ingestion did not start"

    # Purge must skip while ingestion holds the shared lock.
    res = purge.run_once(now=NOW)
    results["purge"] = res

    release.set()
    t.join(timeout=5)
    assert not t.is_alive()

    assert results["purge"]["skipped"] == 1
    assert results["purge"]["reason"] == "already_running"
    assert results["purge"]["deleted"] == 0
    # Candidate still exists (purge never examined/deleted).
    assert incident_repo.get_incident("dgt:1") is not None


def test_purge_active_skips_ingestion():
    started = threading.Event()
    release = threading.Event()
    incident_repo = BlockingIncidentRepo(started=started, release=release)
    ingestion, purge, _, status_repo = _make_services(incident_repo=incident_repo)
    incident_repo.upsert_incidents("dgt_incidents_v37", [_incident(1)])
    _mark_source_ok(status_repo)

    results = {}
    def run_purge():
        results["purge"] = purge.run_once(now=NOW)

    t = threading.Thread(target=run_purge)
    t.start()
    assert started.wait(timeout=2), "purge did not start"

    try:
        ingestion.run_dgt_incidents_once(trigger="manual")
        results["ingest"] = "ran"
    except AlreadyRunningError:
        results["ingest"] = "already_running"

    release.set()
    t.join(timeout=5)
    assert not t.is_alive()

    assert results["ingest"] == "already_running"
    assert results["purge"]["skipped"] == 0


def test_two_purges_simultaneous_only_one_enters():
    started = threading.Event()
    release = threading.Event()
    incident_repo = BlockingIncidentRepo(started=started, release=release)
    _ingestion, purge, _, status_repo = _make_services(incident_repo=incident_repo)
    incident_repo.upsert_incidents("dgt_incidents_v37", [_incident(1)])
    _mark_source_ok(status_repo)

    results = []
    def run_purge():
        results.append(purge.run_once(now=NOW))

    t = threading.Thread(target=run_purge)
    t.start()
    assert started.wait(timeout=2)

    second = purge.run_once(now=NOW)
    release.set()
    t.join(timeout=5)
    assert not t.is_alive()

    assert second["skipped"] == 1
    assert second["reason"] == "already_running"
    assert len(results) == 1
    assert results[0]["skipped"] == 0


def test_two_ingestions_simultaneous_only_one_enters():
    started = threading.Event()
    release = threading.Event()
    adapter = BlockingAdapter(started=started, release=release, result=[])
    ingestion, _purge, _incident_repo, status_repo = _make_services(adapter=adapter)
    _mark_source_ok(status_repo)

    outcomes = []
    def run_ingest():
        try:
            ingestion.run_dgt_incidents_once(trigger="manual")
            outcomes.append("ok")
        except AlreadyRunningError:
            outcomes.append("already_running")

    t = threading.Thread(target=run_ingest)
    t.start()
    assert started.wait(timeout=2)

    try:
        ingestion.run_dgt_incidents_once(trigger="manual")
        outcomes.append("ok")
    except AlreadyRunningError:
        outcomes.append("already_running")

    release.set()
    t.join(timeout=5)
    assert not t.is_alive()

    assert sorted(outcomes) == ["already_running", "ok"]
    assert adapter.calls == 1


def test_exception_during_ingestion_releases_lock():
    started = threading.Event()
    release = threading.Event()
    adapter = BlockingAdapter(started=started, release=release, error=RuntimeError("boom"))
    ingestion, purge, incident_repo, status_repo = _make_services(adapter=adapter)
    _mark_source_ok(status_repo)

    def run_ingest():
        ingestion.run_dgt_incidents_once(trigger="manual")

    t = threading.Thread(target=run_ingest)
    t.start()
    assert started.wait(timeout=2)
    release.set()
    t.join(timeout=10)
    assert not t.is_alive()

    # Lock must be released: purge should be able to enter (not blocked by lock).
    # The failed ingestion marks source as error; restore a safe source status so
    # we can prove purge ran past the coordination lock.
    incident_repo.upsert_incidents("dgt_incidents_v37", [_incident(1)])
    _mark_source_ok(status_repo, last_success_at=NOW - timedelta(minutes=5), last_run_status="ok")
    # clear the error-after-success condition from failed run
    status_repo.upsert(SourceStatus(
        sourceKey="dgt_incidents_v37",
        name="DGT incidents",
        kind="official",
        url="https://example.test",
        enabled=True,
        lastSuccessAt=NOW - timedelta(minutes=5),
        lastErrorAt=None,
        lastRunStatus="ok",
        staleAfterSeconds=1200,
    ))
    res = purge.run_once(now=NOW)
    assert res["skipped"] == 0
    assert res["reason"] != "already_running"
    assert res["deleted"] == 1


def test_exception_during_purge_releases_lock():
    started = threading.Event()
    release = threading.Event()
    incident_repo = BlockingIncidentRepo(started=started, release=release, error=RuntimeError("boom"))
    ingestion, purge, _, status_repo = _make_services(incident_repo=incident_repo)
    incident_repo.upsert_incidents("dgt_incidents_v37", [_incident(1)])
    _mark_source_ok(status_repo)

    results = {}
    def run_purge():
        results["purge"] = purge.run_once(now=NOW)

    t = threading.Thread(target=run_purge)
    t.start()
    assert started.wait(timeout=2)
    release.set()
    t.join(timeout=5)
    assert not t.is_alive()

    assert results["purge"]["reason"] == "error"
    # Lock must be released: ingestion should be able to enter.
    # Use a non-blocking adapter for the follow-up.
    ingestion.adapter = BlockingAdapter(started=threading.Event(), release=threading.Event(), result=[])
    ingestion.adapter.release.set()
    status = ingestion.run_dgt_incidents_once(trigger="manual")
    assert status.lastRunStatus == "ok"


def test_stale_source_purge_omitted():
    _ingestion, purge, incident_repo, status_repo = _make_services()
    incident_repo.upsert_incidents("dgt_incidents_v37", [_incident(1)])
    _mark_source_ok(status_repo, last_success_at=NOW - timedelta(hours=2), last_run_status="ok")
    res = purge.run_once(now=NOW)
    assert res["skipped"] == 1
    assert res["reason"] == "source_not_fresh:stale"
    assert incident_repo.get_incident("dgt:1") is not None


def test_live_safe_source_purge_allowed():
    _ingestion, purge, incident_repo, status_repo = _make_services()
    incident_repo.upsert_incidents("dgt_incidents_v37", [_incident(1)])
    _mark_source_ok(status_repo, last_success_at=NOW - timedelta(minutes=5), last_run_status="ok")
    res = purge.run_once(now=NOW)
    assert res["skipped"] == 0
    assert res["deleted"] == 1


def test_reappeared_incident_not_deleted_during_purge_race():
    """Real race: purge selects old-unseen candidate, incident becomes current before delete.

    The repo is the memory repo; we inject the mutation at delete boundary by
    making the stored item appear fresh when the delete recheck reads it.
    """
    incident_repo = InMemoryIncidentRepository()
    _ingestion, purge, _, status_repo = _make_services(incident_repo=incident_repo)
    incident_repo.upsert_incidents("dgt_incidents_v37", [_incident(1, observedAt=NOW - timedelta(hours=49))])
    _mark_source_ok(status_repo)

    class RacingDict(dict):
        def __getitem__(self, k):
            item = super().__getitem__(k)
            if getattr(item, "id", None) == "dgt:1":
                # Simulate reappearance/current observation right before delete.
                item.observedAt = NOW - timedelta(minutes=1)
                item.status = "active"
                item.resolvedAt = None
            return item

        def get(self, k, default=None):
            if k in self:
                return self.__getitem__(k)
            return default

    # Force the reappearance to be visible during the delete phase.
    incident_repo._items = RacingDict(incident_repo._items)

    res = purge.run_once(now=NOW)
    assert res["examined"] == 1
    assert res["deleted"] == 0
    assert incident_repo.get_incident("dgt:1") is not None
