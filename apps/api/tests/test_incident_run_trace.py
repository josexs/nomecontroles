"""T3 traceability: the run_id of each ingestion reaches the incidents it
observes as ``lastRunId`` (insert and update paths, both backends).

Hermetic: stub adapters only, memory or mongomock repositories. No Atlas,
no network, no ``.env`` involved (services are built directly).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import mongomock
import pytest

from nomecontroles_api.domain.models import Incident, SourceRef
from nomecontroles_api.repositories.memory import (
    InMemoryIncidentRepository,
    InMemoryIngestionRunRepository,
    InMemorySourceStatusRepository,
)
from nomecontroles_api.repositories.mongo import (
    MongoIncidentRepository,
    MongoIngestionRunRepository,
    MongoSourceStatusRepository,
)
from nomecontroles_api.services.ingestion import IngestionService

NOW = datetime(2026, 12, 14, 9, 30, tzinfo=timezone.utc)
SOURCE = SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official")


def _incident(i: int = 1, **overrides):
    base = dict(
        id=f"dgt:sit1rec{i}",
        sourceId=f"sit:s:rec:{i}",
        road="A-6",
        title="Obras",
        source=SOURCE,
        observedAt=NOW,
        raw={"sourceKey": "dgt_incidents_v37"},
    )
    base.update(overrides)
    return Incident(**base)


class _StubAdapter:
    def __init__(self, records=None, exc=None, fail_first=0):
        self.records = records if records is not None else []
        self.exc = exc
        self.fail_first = fail_first
        self.calls = 0

    def fetch_and_parse(self, *, observed_at=None):
        self.calls += 1
        if self.calls <= self.fail_first:
            raise TimeoutError("boom")
        if self.exc is not None:
            raise self.exc
        for record in self.records:
            record.observedAt = observed_at or NOW
        return self.records


def _memory_service(adapter):
    return IngestionService(
        incident_repo=InMemoryIncidentRepository(),
        source_status_repo=InMemorySourceStatusRepository(),
        adapter=adapter,
        run_repo=InMemoryIngestionRunRepository(),
    )


def _mongo_service(adapter):
    db = mongomock.MongoClient()["testdb"]
    MongoIncidentRepository(db).ensure_indexes()
    MongoIngestionRunRepository(db).ensure_indexes()
    return IngestionService(
        incident_repo=MongoIncidentRepository(db),
        source_status_repo=MongoSourceStatusRepository(db),
        adapter=adapter,
        run_repo=MongoIngestionRunRepository(db),
    )


def _services(make_adapter):
    """Build (memory, mongo) service pairs with a fresh adapter each.

    The factory is called once per backend so retries/counters never leak
    state across backends.
    """
    return [("memory", _memory_service(make_adapter())), ("mongo", _mongo_service(make_adapter()))]


def _only_run(svc):
    runs, total = svc.run_repo.list_runs()
    assert total == 1
    return runs[0]


@pytest.mark.parametrize("name,svc", _services(lambda: _StubAdapter([_incident(1), _incident(2)])))
def test_new_run_stamps_new_incidents(name, svc):
    status = svc.run_dgt_incidents_once(trigger="manual", run_id="run-abc")
    assert status.lastRunStatus == "ok"
    run = _only_run(svc)
    assert run.id == "run-abc"
    assert run.trigger == "manual"
    for i in (1, 2):
        stored = svc.incident_repo.get_incident(f"dgt:sit1rec{i}")
        assert stored is not None, name
        assert stored.lastRunId == "run-abc", name
        assert stored.firstSeenAt is not None, name


@pytest.mark.parametrize("name,svc", _services(lambda: _StubAdapter([_incident(1)])))
def test_new_run_updates_last_run_id_and_keeps_first_seen_at(name, svc):
    svc.incident_repo.upsert_incidents("dgt_incidents_v37", [_incident(1, observedAt=NOW - timedelta(days=2))])
    before = svc.incident_repo.get_incident("dgt:sit1rec1")
    assert before is not None and before.firstSeenAt is not None
    assert before.lastRunId is None
    svc.run_dgt_incidents_once(trigger="scheduled", run_id="run-second")
    stored = svc.incident_repo.get_incident("dgt:sit1rec1")
    assert stored is not None
    assert stored.lastRunId == "run-second", name
    assert stored.firstSeenAt == before.firstSeenAt, name  # untouched by the trace update


@pytest.mark.parametrize("name,svc", _services(lambda: _StubAdapter([_incident(1)])))
def test_retry_keeps_single_run_id(name, svc):
    svc.adapter.fail_first = 1  # first HTTP attempt fails, retry succeeds
    svc.run_dgt_incidents_once(trigger="manual", run_id="run-retry")
    assert svc.adapter.calls == 2
    run = _only_run(svc)
    assert run.id == "run-retry" and run.status == "ok"
    stored = svc.incident_repo.get_incident("dgt:sit1rec1")
    assert stored is not None and stored.lastRunId == "run-retry", name


@pytest.mark.parametrize("name,svc", _services(lambda: _StubAdapter([_incident(1)])))
def test_distinct_executions_rotate_last_run_id(name, svc):
    svc.run_dgt_incidents_once(trigger="manual", run_id="run-one")
    svc.run_dgt_incidents_once(trigger="scheduled", run_id="run-two")
    stored = svc.incident_repo.get_incident("dgt:sit1rec1")
    assert stored is not None and stored.lastRunId == "run-two", name
    runs, total = svc.run_repo.list_runs()
    assert total == 2
    assert {r.id for r in runs} == {"run-one", "run-two"}


def test_upsert_without_run_id_keeps_previous_behavior():
    repo = InMemoryIncidentRepository()
    assert repo.upsert_incidents("k", [_incident(1)]) == {"inserted": 1, "updated": 0, "total": 1}
    stored = repo.get_incident("dgt:sit1rec1")
    assert stored is not None and stored.lastRunId is None
    assert stored.firstSeenAt is not None
    # Re-upsert without run_id: counts as update, leaves trace fields alone.
    assert repo.upsert_incidents("k", [_incident(1, title="changed")]) == {"inserted": 0, "updated": 1, "total": 1}
    stored = repo.get_incident("dgt:sit1rec1")
    assert stored is not None and stored.lastRunId is None and stored.title == "changed"


def test_none_run_id_never_clears_previous_identifier():
    repo = InMemoryIncidentRepository()
    svc = IngestionService(
        incident_repo=repo,
        source_status_repo=InMemorySourceStatusRepository(),
        adapter=_StubAdapter([_incident(1)]),
        run_repo=InMemoryIngestionRunRepository(),
    )
    svc.run_dgt_incidents_once(trigger="manual", run_id="run-keep")
    assert repo.get_incident("dgt:sit1rec1") is not None
    assert repo.get_incident("dgt:sit1rec1").lastRunId == "run-keep"  # type: ignore[union-attr]
    # A later upsert carrying no run_id must not wipe it (T2 merge rule).
    repo.upsert_incidents("k", [_incident(1, title="changed")])
    assert repo.get_incident("dgt:sit1rec1").lastRunId == "run-keep"  # type: ignore[union-attr]


@pytest.mark.parametrize("name,svc", _services(lambda: _StubAdapter(exc=RuntimeError("feed down"))))
def test_failed_run_attributes_no_incidents(name, svc):
    # A previous good run leaves one traced incident behind.
    svc.adapter.exc = None
    svc.adapter.records = [_incident(1)]
    svc.run_dgt_incidents_once(trigger="manual", run_id="run-good")
    # The failing run records an error run and upserts nothing.
    svc.adapter.exc = RuntimeError("feed down")
    svc.adapter.records = []
    status = svc.run_dgt_incidents_once(trigger="manual", run_id="run-bad")
    assert status.lastRunStatus == "error"
    runs, total = svc.run_repo.list_runs()
    assert total == 2
    bad = next(r for r in runs if r.id == "run-bad")
    assert bad.status == "error"
    assert svc.incident_repo.count() == 1, name
    stored = svc.incident_repo.get_incident("dgt:sit1rec1")
    assert stored is not None and stored.lastRunId == "run-good", name


@pytest.mark.parametrize("name,svc", _services(lambda: _StubAdapter([_incident(1)])))
def test_dedup_still_holds_with_tracing(name, svc):
    svc.run_dgt_incidents_once(trigger="manual", run_id="run-a")
    svc.run_dgt_incidents_once(trigger="manual", run_id="run-b")
    assert svc.incident_repo.count() == 1, name
    stored = svc.incident_repo.get_incident("dgt:sit1rec1")
    assert stored is not None and stored.lastRunId == "run-b", name


def test_mongo_and_memory_agree_on_trace():
    seen = {}
    for name, svc in _services(lambda: _StubAdapter([_incident(1, observedAt=NOW - timedelta(days=1)), _incident(2)])):
        svc.run_dgt_incidents_once(trigger="manual", run_id="run-x")
        svc.run_dgt_incidents_once(trigger="scheduled", run_id="run-y")
        dump = {}
        for i in (1, 2):
            item = svc.incident_repo.get_incident(f"dgt:sit1rec{i}")
            assert item is not None
            assert item.lastRunId == "run-y", name
            assert item.firstSeenAt is not None, name  # set on first insert, kept since
            data = item.model_dump(mode="json")
            # Wall-clock observations legitimately differ by microseconds
            # between runs; the rest must agree exactly.
            for volatile in ("observedAt", "firstSeenAt", "updatedAt", "reportedAt", "startAt"):
                data.pop(volatile, None)
            dump[i] = data
        seen[name] = dump
    assert seen["memory"] == seen["mongo"]
