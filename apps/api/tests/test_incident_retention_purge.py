from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import Incident, SourceRef, SourceStatus, compute_lifecycle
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
        observedAt=NOW - timedelta(minutes=5),
        raw={"sourceKey": "dgt_incidents_v37"},
    )
    base.update(overrides)
    return Incident(**base)


def _make_app(**overrides):
    base = dict(
        APP_ENV="test",
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
        MONGODB_URI="",
        CORS_ORIGINS="http://localhost:3100",
        DGT_INCIDENTS_STALE_AFTER_SECONDS=1200,
    )
    base.update(overrides)
    return create_app(Settings(**base))


def _seed(app, incidents):
    app.state.services.incident_repo.upsert_incidents("dgt_incidents_v37", incidents)


def _mark_source_ok(app, *, last_success_at=None, last_error_at=None, last_run_status="ok"):
    app.state.services.source_status_repo.upsert(
        SourceStatus(
            sourceKey="dgt_incidents_v37",
            name="DGT incidents",
            kind="official",
            url="https://example.test",
            enabled=True,
            lastSuccessAt=last_success_at or NOW,
            lastErrorAt=last_error_at,
            lastRunStatus=last_run_status,
            staleAfterSeconds=1200,
        )
    )


def _purge(app, **kwargs):
    svc = IncidentPurgeService(
        incident_repo=app.state.services.incident_repo,
        source_status_repo=app.state.services.source_status_repo,
        fresh_after_seconds=1200,
        unseen_retention_hours=48,
        resolved_retention_hours=48,
        batch_size=500,
        dry_run=False,
    )
    for k, v in kwargs.items():
        setattr(svc, k, v)
    return svc.run_once(now=NOW)


def test_current_recent_is_current():
    assert compute_lifecycle(status="active", observed_at=NOW - timedelta(minutes=5), resolved_at=None, now=NOW, fresh_after_seconds=1200) == "current"


def test_unseen_after_freshness_window():
    assert compute_lifecycle(status="active", observed_at=NOW - timedelta(minutes=21), resolved_at=None, now=NOW, fresh_after_seconds=1200) == "unseen"


def test_unseen_reappears_as_current_on_new_observation():
    # same identity upserted again with fresh observedAt => current
    app = _make_app()
    with TestClient(app):
        repo = app.state.services.incident_repo
        repo.upsert_incidents("dgt_incidents_v37", [_incident(1, observedAt=NOW - timedelta(hours=3))])
        stored = repo.get_incident("dgt:1")
        assert stored is not None
        assert compute_lifecycle(status=stored.status, observed_at=stored.observedAt, resolved_at=stored.resolvedAt, now=NOW, fresh_after_seconds=1200) == "unseen"
        # reappears
        repo.upsert_incidents("dgt_incidents_v37", [_incident(1, observedAt=NOW - timedelta(minutes=1), status="active")])
        stored = repo.get_incident("dgt:1")
        assert stored is not None
        assert compute_lifecycle(status=stored.status, observed_at=stored.observedAt, resolved_at=stored.resolvedAt, now=NOW, fresh_after_seconds=1200) == "current"


def test_explicit_resolution_becomes_resolved():
    assert compute_lifecycle(status="active", observed_at=NOW - timedelta(minutes=1), resolved_at=NOW - timedelta(minutes=2), now=NOW, fresh_after_seconds=1200) == "resolved"


def test_absence_in_feed_does_not_resolve():
    app = _make_app()
    with TestClient(app):
        repo = app.state.services.incident_repo
        repo.upsert_incidents("dgt_incidents_v37", [_incident(1, observedAt=NOW - timedelta(minutes=5))])
        # simulate "absence": no upsert, just time passes beyond freshness
        stored = repo.get_incident("dgt:1")
        assert stored is not None
        assert stored.resolvedAt is None
        assert compute_lifecycle(status=stored.status, observed_at=stored.observedAt, resolved_at=stored.resolvedAt, now=NOW + timedelta(hours=2), fresh_after_seconds=1200) == "unseen"


def test_scheduled_and_unknown_not_current_when_recent():
    assert compute_lifecycle(status="scheduled", observed_at=NOW - timedelta(minutes=1), resolved_at=None, now=NOW, fresh_after_seconds=1200) == "unseen"
    assert compute_lifecycle(status="unknown", observed_at=NOW - timedelta(minutes=1), resolved_at=None, now=NOW, fresh_after_seconds=1200) == "unseen"


def test_legacy_without_dates_is_safe_unseen():
    # missing observedAt => cannot be current
    assert compute_lifecycle(status="active", observed_at=None, resolved_at=None, now=NOW, fresh_after_seconds=1200) == "unseen"


def test_purge_unseen_older_than_48h_deleted():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=49), status="active")])
        _mark_source_ok(app)
        res = _purge(app)
        assert res["deleted"] == 1
        assert app.state.services.incident_repo.get_incident("dgt:1") is None


def test_purge_unseen_younger_than_48h_kept():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=47), status="active")])
        _mark_source_ok(app)
        res = _purge(app)
        assert res["deleted"] == 0
        assert app.state.services.incident_repo.get_incident("dgt:1") is not None


def test_purge_resolved_older_than_48h_deleted():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=72), status="active", resolvedAt=NOW - timedelta(hours=49))])
        _mark_source_ok(app)
        res = _purge(app)
        assert res["deleted"] == 1
        assert app.state.services.incident_repo.get_incident("dgt:1") is None


def test_purge_resolved_younger_than_48h_kept():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=72), status="active", resolvedAt=NOW - timedelta(hours=47))])
        _mark_source_ok(app)
        res = _purge(app)
        assert res["deleted"] == 0
        assert app.state.services.incident_repo.get_incident("dgt:1") is not None


def test_purge_never_deletes_current():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(minutes=5), status="active")])
        _mark_source_ok(app)
        res = _purge(app)
        assert res["deleted"] == 0
        assert app.state.services.incident_repo.get_incident("dgt:1") is not None


def test_purge_never_deletes_legacy_without_safe_age():
    app = _make_app()
    with TestClient(app):
        # legacy: no observedAt, no resolvedAt => age unknown
        _seed(app, [_incident(1, observedAt=None, status="unknown", firstSeenAt=None)])
        _mark_source_ok(app)
        res = _purge(app)
        assert res["deleted"] == 0
        assert app.state.services.incident_repo.get_incident("dgt:1") is not None


def test_purge_dry_run_does_not_delete():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=49), status="active")])
        _mark_source_ok(app)
        res = _purge(app, dry_run=True)
        assert res["deleted"] == 0
        assert res["examined"] == 1
        assert app.state.services.incident_repo.get_incident("dgt:1") is not None


def test_purge_idempotent():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=49), status="active")])
        _mark_source_ok(app)
        r1 = _purge(app)
        r2 = _purge(app)
        assert r1["deleted"] == 1
        assert r2["deleted"] == 0
        assert r2["examined"] == 0


def test_purge_skips_when_source_last_run_error():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=49), status="active")])
        _mark_source_ok(app, last_run_status="error")
        res = _purge(app)
        assert res["skipped"] == 1
        assert res["reason"] == "last_run_error"
        assert app.state.services.incident_repo.get_incident("dgt:1") is not None


def test_purge_skips_when_no_successful_ingestion():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=49), status="active")])
        # no source status at all
        res = _purge(app)
        assert res["skipped"] == 1
        assert app.state.services.incident_repo.get_incident("dgt:1") is not None


def test_purge_allows_fresh_source_with_last_run_ok():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=49), status="active")])
        _mark_source_ok(app, last_success_at=NOW - timedelta(minutes=5), last_run_status="ok")
        res = _purge(app)
        assert res["skipped"] == 0
        assert res["deleted"] == 1


def test_purge_skips_when_source_is_stale_even_if_last_run_ok():
    """Stale freshness means no recent successful observation; do not purge on old 'ok' alone."""
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=49), status="active")])
        # last run ok but success is older than staleAfterSeconds (1200s) => freshness stale
        _mark_source_ok(app, last_success_at=NOW - timedelta(hours=2), last_run_status="ok")
        res = _purge(app)
        assert res["skipped"] == 1
        assert res["reason"] == "source_not_fresh:stale"
        assert res["deleted"] == 0
        assert app.state.services.incident_repo.get_incident("dgt:1") is not None


def test_purge_skips_when_source_freshness_unavailable():
    """Unavailable freshness (no last successful observation) must block purge."""
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=49), status="active")])
        # No lastSuccessAt => compute_freshness(...) == "unavailable".
        app.state.services.source_status_repo.upsert(
            SourceStatus(
                sourceKey="dgt_incidents_v37",
                name="DGT incidents",
                kind="official",
                url="https://example.test",
                enabled=True,
                lastSuccessAt=None,
                lastErrorAt=None,
                lastRunStatus="ok",
                staleAfterSeconds=1200,
            )
        )
        res = _purge(app)
        assert res["skipped"] == 1
        assert res["reason"] == "source_not_fresh:unavailable"
        assert res["deleted"] == 0
        assert app.state.services.incident_repo.get_incident("dgt:1") is not None


def test_purge_skips_when_last_run_failed():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=49), status="active")])
        _mark_source_ok(app, last_success_at=NOW - timedelta(minutes=5), last_run_status="error")
        res = _purge(app)
        assert res["skipped"] == 1
        assert res["reason"] == "last_run_error"
        assert app.state.services.incident_repo.get_incident("dgt:1") is not None


def test_purge_skips_when_error_after_last_success():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=49), status="active")])
        _mark_source_ok(app, last_success_at=NOW - timedelta(hours=2), last_error_at=NOW - timedelta(minutes=5), last_run_status="ok")
        res = _purge(app)
        assert res["skipped"] == 1
        assert res["reason"] == "error_after_last_success"
        assert app.state.services.incident_repo.get_incident("dgt:1") is not None


def test_purge_batch_limit():
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(i, observedAt=NOW - timedelta(hours=49), status="active") for i in range(1, 6)])
        _mark_source_ok(app)
        res = _purge(app, batch_size=2)
        assert res["deleted"] == 2
        remaining = app.state.services.incident_repo.count()
        assert remaining == 3


def test_purge_ignores_persisted_running_run_record_without_coordination_lock():
    """A persisted IngestionRun(status='running') record does NOT by itself block purge.

    Purge safety is enforced by source freshness/status guards and by the shared
    in-process coordination lock. A run-repo 'running' row alone is not the
    coordination mechanism (and can be stale/orphaned).

    Real ingest↔purge mutual exclusion is proven by
    tests/test_ingest_purge_coordination.py using real threads and the shared lock.
    """
    app = _make_app()
    with TestClient(app):
        _seed(app, [_incident(1, observedAt=NOW - timedelta(hours=49), status="active")])
        # source looks fresh/ok (last successful ingest recent)
        _mark_source_ok(app, last_success_at=NOW - timedelta(minutes=5), last_run_status="ok")
        # Persisted 'running' record only (no shared lock held in this test).
        from nomecontroles_api.domain.models import IngestionRun
        app.state.services.run_repo.save_run(IngestionRun(
            id="run_running_1",
            sourceKey="dgt_incidents_v37",
            sourceName="DGT incidents",
            trigger="manual",
            startedAt=NOW - timedelta(minutes=1),
            status="running",
        ))
        res = _purge(app)
        # Expected: purge is not blocked by the DB/run-repo record alone.
        assert res["skipped"] == 0
        assert res["deleted"] == 1
