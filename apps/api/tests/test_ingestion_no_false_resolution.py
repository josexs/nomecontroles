from __future__ import annotations

from datetime import datetime, timedelta, timezone

from nomecontroles_api.domain.models import Incident, SourceRef, compute_lifecycle
from nomecontroles_api.repositories.memory import InMemoryIncidentRepository, InMemoryIngestionRunRepository, InMemorySourceStatusRepository
from nomecontroles_api.services.ingestion import IngestionService

NOW = datetime(2026, 12, 14, 12, 0, tzinfo=timezone.utc)
SOURCE = SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official")


def _incident(i: int = 1, **overrides):
    base = dict(
        id=f"dgt:{i}",
        sourceId=f"sit:s:rec:{i}",
        road="A-6",
        title="Incidencia",
        source=SOURCE,
        status="active",
        observedAt=NOW,
        raw={"sourceKey": "dgt_incidents_v37"},
    )
    base.update(overrides)
    return Incident(**base)


class _StubAdapter:
    def __init__(self, records=None, exc=None):
        self.records = records if records is not None else []
        self.exc = exc
        self.calls = 0

    def fetch_and_parse(self, *, observed_at=None):
        self.calls += 1
        if self.exc is not None:
            raise self.exc
        for r in self.records:
            r.observedAt = observed_at or NOW
        return self.records


def _svc(adapter):
    return IngestionService(
        incident_repo=InMemoryIncidentRepository(),
        source_status_repo=InMemorySourceStatusRepository(),
        adapter=adapter,
        stale_after_seconds=1200,
        run_repo=InMemoryIngestionRunRepository(),
    )


def test_failed_ingestion_does_not_delete_or_resolve_existing():
    svc = _svc(_StubAdapter([_incident(1)]))
    svc.run_dgt_incidents_once(trigger="manual", run_id="ok1")
    svc.adapter.exc = RuntimeError("boom")
    svc.adapter.records = []
    status = svc.run_dgt_incidents_once(trigger="manual", run_id="bad1")
    assert status.lastRunStatus == "error"
    stored = svc.incident_repo.get_incident("dgt:1")
    assert stored is not None
    assert stored.resolvedAt is None
    assert svc.incident_repo.count() == 1


def test_partial_or_missing_feed_does_not_resolve_absent_incident():
    svc = _svc(_StubAdapter([_incident(1), _incident(2)]))
    svc.run_dgt_incidents_once(trigger="manual", run_id="ok1")
    # next run only sees incident 1 (incident 2 absent from feed)
    svc.adapter.records = [_incident(1)]
    svc.adapter.exc = None
    status = svc.run_dgt_incidents_once(trigger="manual", run_id="ok2")
    assert status.lastRunStatus == "ok"
    missing = svc.incident_repo.get_incident("dgt:2")
    assert missing is not None
    assert missing.resolvedAt is None
    # becomes unseen only by freshness window, not resolved
    ref_now = (missing.observedAt or NOW) + timedelta(hours=2)
    assert compute_lifecycle(status=missing.status, observed_at=missing.observedAt, resolved_at=missing.resolvedAt, now=ref_now, fresh_after_seconds=1200) == "unseen"


def test_reappearance_before_purge_restores_current():
    svc = _svc(_StubAdapter([_incident(1)]))
    svc.run_dgt_incidents_once(trigger="manual", run_id="ok1")
    # disappears for a while (no upsert, just time passes)
    svc.adapter.records = []
    svc.run_dgt_incidents_once(trigger="manual", run_id="ok2")
    stored = svc.incident_repo.get_incident("dgt:1")
    assert stored is not None
    ref_now = (stored.observedAt or NOW) + timedelta(hours=2)
    assert compute_lifecycle(status=stored.status, observed_at=stored.observedAt, resolved_at=stored.resolvedAt, now=ref_now, fresh_after_seconds=1200) == "unseen"
    # reappears
    svc.adapter.records = [_incident(1)]
    svc.run_dgt_incidents_once(trigger="manual", run_id="ok3")
    stored = svc.incident_repo.get_incident("dgt:1")
    assert stored is not None
    assert compute_lifecycle(status=stored.status, observed_at=stored.observedAt, resolved_at=stored.resolvedAt, now=(stored.observedAt or NOW) + timedelta(minutes=1), fresh_after_seconds=1200) == "current"
