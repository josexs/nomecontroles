from __future__ import annotations

from datetime import datetime, timedelta, timezone

from nomecontroles_api.domain.models import compute_freshness


def test_compute_freshness_live_stale_unavailable():
    now = datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc)
    assert compute_freshness(last_success_at=None, stale_after_seconds=300, now=now) == "unavailable"
    assert compute_freshness(last_success_at=now - timedelta(seconds=60), stale_after_seconds=300, now=now) == "live"
    assert compute_freshness(last_success_at=now - timedelta(seconds=600), stale_after_seconds=300, now=now) == "stale"
