from __future__ import annotations

from datetime import datetime, timedelta, timezone

from nomecontroles_api.domain.models import Incident, SourceRef, compute_lifecycle
from nomecontroles_api.repositories.memory import InMemoryIncidentRepository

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


def test_resolved_incident_reopens_when_reobserved_active_after_resolution():
    repo = InMemoryIncidentRepository()
    repo.upsert_incidents("dgt_incidents_v37", [_incident(1, observedAt=NOW - timedelta(hours=2), resolvedAt=NOW - timedelta(hours=1))])
    stored = repo.get_incident("dgt:1")
    assert stored is not None and stored.resolvedAt is not None
    # Reappears in feed as active after resolution timestamp.
    repo.upsert_incidents("dgt_incidents_v37", [_incident(1, observedAt=NOW, status="active")])
    stored = repo.get_incident("dgt:1")
    assert stored is not None
    assert stored.resolvedAt is None
    assert compute_lifecycle(status=stored.status, observed_at=stored.observedAt, resolved_at=stored.resolvedAt, now=NOW, fresh_after_seconds=1200) == "current"


def test_resolved_incident_stays_resolved_when_no_new_active_observation():
    repo = InMemoryIncidentRepository()
    repo.upsert_incidents("dgt_incidents_v37", [_incident(1, observedAt=NOW - timedelta(hours=2), resolvedAt=NOW - timedelta(hours=1))])
    # No new observation arrives (absence) - merge not called. State remains resolved.
    stored = repo.get_incident("dgt:1")
    assert stored is not None
    assert stored.resolvedAt == NOW - timedelta(hours=1)


def test_resolved_incident_not_reopened_by_non_active_observation():
    repo = InMemoryIncidentRepository()
    repo.upsert_incidents("dgt_incidents_v37", [_incident(1, observedAt=NOW - timedelta(hours=2), resolvedAt=NOW - timedelta(hours=1))])
    repo.upsert_incidents("dgt_incidents_v37", [_incident(1, observedAt=NOW, status="unknown")])
    stored = repo.get_incident("dgt:1")
    assert stored is not None
    assert stored.resolvedAt is not None
