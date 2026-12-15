from __future__ import annotations

from datetime import datetime, timedelta, timezone

from nomecontroles_api.domain.models import (
    INCIDENT_CURRENT_THRESHOLD_SECONDS,
    INCIDENT_HISTORIC_AFTER_DAYS,
    Incident,
    SourceRef,
    compute_lifecycle,
)

NOW = datetime(2026, 12, 14, 9, 30, tzinfo=timezone.utc)


def _incident(**overrides):
    base = dict(
        id="dgt:x",
        sourceId="sit:s:rec:1",
        road="A-6",
        title="Obras",
        source=SourceRef(name="DGT incidents", kind="official"),
    )
    base.update(overrides)
    return Incident(**base)


def test_lifecycle_threshold_constants():
    # D3 (single centralized threshold) and D5 (90-day historic rule).
    assert INCIDENT_CURRENT_THRESHOLD_SECONDS == 300
    assert INCIDENT_HISTORIC_AFTER_DAYS == 90


def test_model_defaults_keep_old_records_valid():
    incident = _incident()
    assert incident.firstSeenAt is None
    assert incident.resolvedAt is None
    assert incident.lastRunId is None
    # Old shape stays valid and serializes with the new optional fields.
    data = incident.model_dump(mode="json")
    assert data["firstSeenAt"] is None
    assert data["resolvedAt"] is None
    assert data["lastRunId"] is None


def test_model_roundtrip_with_new_fields():
    incident = _incident(
        firstSeenAt=NOW - timedelta(days=2),
        resolvedAt=NOW - timedelta(hours=1),
        lastRunId="abc123",
    )
    assert incident.firstSeenAt == NOW - timedelta(days=2)
    assert incident.resolvedAt == NOW - timedelta(hours=1)
    assert incident.lastRunId == "abc123"


def test_current_requires_active_and_fresh_observation():
    assert (
        compute_lifecycle(status="active", observed_at=NOW - timedelta(seconds=10), resolved_at=None, now=NOW)
        == "current"
    )
    # Exact boundary is still current.
    assert (
        compute_lifecycle(status="active", observed_at=NOW - timedelta(seconds=300), resolved_at=None, now=NOW)
        == "current"
    )


def test_unseen_when_not_recently_observed():
    assert (
        compute_lifecycle(status="active", observed_at=NOW - timedelta(seconds=301), resolved_at=None, now=NOW)
        == "unseen"
    )
    # Missing observation can never be current.
    assert compute_lifecycle(status="active", observed_at=None, resolved_at=None, now=NOW) == "unseen"
    # Non-active statuses are never current, even when freshly observed.
    for status in ("scheduled", "unknown"):
        assert (
            compute_lifecycle(status=status, observed_at=NOW - timedelta(seconds=10), resolved_at=None, now=NOW)
            == "unseen"
        )
    # A cleared status WITHOUT resolved_at is not an explicit confirmation.
    assert (
        compute_lifecycle(status="cleared", observed_at=NOW - timedelta(seconds=10), resolved_at=None, now=NOW)
        == "unseen"
    )


def test_resolution_takes_precedence_over_freshness():
    # Freshly observed but explicitly resolved stays resolved.
    assert (
        compute_lifecycle(
            status="active",
            observed_at=NOW - timedelta(seconds=10),
            resolved_at=NOW - timedelta(days=1),
            now=NOW,
        )
        == "resolved"
    )


def test_historic_only_after_more_than_90_days_resolved():
    # Exactly 90 days is still resolved; historic requires MORE than 90 days.
    assert (
        compute_lifecycle(
            status="active",
            observed_at=NOW - timedelta(seconds=10),
            resolved_at=NOW - timedelta(days=90),
            now=NOW,
        )
        == "resolved"
    )
    assert (
        compute_lifecycle(status="active", observed_at=None, resolved_at=NOW - timedelta(days=200), now=NOW)
        == "historic"
    )
    # 90 days plus one instant crosses into historic.
    assert (
        compute_lifecycle(
            status="active",
            observed_at=NOW - timedelta(seconds=10),
            resolved_at=NOW - timedelta(days=90, seconds=1),
            now=NOW,
        )
        == "historic"
    )
    # Just under the boundary is still resolved.
    assert (
        compute_lifecycle(
            status="active",
            observed_at=None,
            resolved_at=NOW - timedelta(days=89),
            now=NOW,
        )
        == "resolved"
    )


def test_naive_datetimes_read_as_utc():
    naive_obs = (NOW - timedelta(seconds=10)).replace(tzinfo=None)
    assert compute_lifecycle(status="active", observed_at=naive_obs, resolved_at=None, now=NOW) == "current"
    naive_now = NOW.replace(tzinfo=None)
    assert (
        compute_lifecycle(status="active", observed_at=NOW - timedelta(seconds=10), resolved_at=None, now=naive_now)
        == "current"
    )
    naive_resolved = (NOW - timedelta(days=100)).replace(tzinfo=None)
    assert (
        compute_lifecycle(status="active", observed_at=None, resolved_at=naive_resolved, now=NOW) == "historic"
    )


def test_future_dates_never_crash_nor_misclassify():
    # Clock skew on observation is read generously (still current).
    assert (
        compute_lifecycle(status="active", observed_at=NOW + timedelta(minutes=5), resolved_at=None, now=NOW)
        == "current"
    )
    # A future resolution is confirmed but not historic.
    assert (
        compute_lifecycle(status="active", observed_at=None, resolved_at=NOW + timedelta(days=1), now=NOW)
        == "resolved"
    )


def test_custom_thresholds_are_honored():
    assert (
        compute_lifecycle(
            status="active",
            observed_at=NOW - timedelta(seconds=120),
            resolved_at=None,
            now=NOW,
            fresh_after_seconds=60,
        )
        == "unseen"
    )
    assert (
        compute_lifecycle(
            status="active",
            observed_at=None,
            resolved_at=NOW - timedelta(days=10),
            now=NOW,
            historic_after_days=7,
        )
        == "historic"
    )


def test_old_record_shape_computes_unseen_and_new_record_current():
    old = _incident(status="active", observedAt=NOW - timedelta(days=2))
    assert (
        compute_lifecycle(status=old.status, observed_at=old.observedAt, resolved_at=old.resolvedAt, now=NOW)
        == "unseen"
    )
    fresh = _incident(
        status="active", observedAt=NOW - timedelta(seconds=30), firstSeenAt=NOW - timedelta(days=2), lastRunId="run1"
    )
    assert (
        compute_lifecycle(status=fresh.status, observed_at=fresh.observedAt, resolved_at=fresh.resolvedAt, now=NOW)
        == "current"
    )


def test_recent_scheduled_or_unknown_are_not_current():
    # B2 decision: only active observations can be "current". Recent scheduled/
    # unknown incidents remain "unseen" (not resolved, not actively current).
    recent = NOW - timedelta(minutes=1)
    assert compute_lifecycle(status="scheduled", observed_at=recent, resolved_at=None, now=NOW) == "unseen"
    assert compute_lifecycle(status="unknown", observed_at=recent, resolved_at=None, now=NOW) == "unseen"
    # Active remains current when fresh.
    assert compute_lifecycle(status="active", observed_at=recent, resolved_at=None, now=NOW) == "current"
