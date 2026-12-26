from __future__ import annotations

from datetime import datetime, timezone

import pytest

from nomecontroles_api.adapters.madrid_traffic import SOURCE_KEY
from nomecontroles_api.domain.models import GeoJSONGeometry, SourceRef, TrafficPoint
from nomecontroles_api.repositories.memory import InMemoryIngestionRunRepository, InMemorySourceStatusRepository, InMemoryTrafficPointRepository
from nomecontroles_api.services.ingestion import AlreadyRunningError
from nomecontroles_api.services.madrid_traffic_ingestion import MadridTrafficIngestionService


def _point(source_id: str, observed_at: datetime) -> TrafficPoint:
    return TrafficPoint(
        id=f"madrid_pm:{source_id}",
        sourceId=source_id,
        name=f"PM {source_id}",
        geometry=GeoJSONGeometry(type="Point", coordinates=[-3.7, 40.4]),
        source=SourceRef(name="Ayuntamiento de Madrid (tráfico intensidad)", kind="official", url="https://datos.madrid.es"),
        observedAt=observed_at,
        feedTimestamp=observed_at,
        freshness="live",
        reliability="reliable",
    )


class FakeAdapter:
    def __init__(self, batches):
        self._batches = list(batches)
        self.calls = 0

    def fetch_and_parse(self, *, observed_at=None):
        self.calls += 1
        item = self._batches.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def test_ingest_upserts_and_keeps_existing_on_partial_snapshot():
    repo = InMemoryTrafficPointRepository()
    status = InMemorySourceStatusRepository()
    runs = InMemoryIngestionRunRepository()
    now = datetime(2026, 12, 26, 10, 0, tzinfo=timezone.utc)
    adapter = FakeAdapter([
        [_point("1", now), _point("2", now)],
        [_point("1", now)],  # missing 2 -> must NOT be deleted
    ])
    svc = MadridTrafficIngestionService(traffic_repo=repo, source_status_repo=status, adapter=adapter, run_repo=runs, min_ratio_vs_previous=0.0, crs_confirmed=True)

    st1 = svc.run_madrid_traffic_once()
    assert st1.lastRunStatus == "ok"
    assert repo.count() == 2

    st2 = svc.run_madrid_traffic_once()
    assert st2.lastRunStatus == "ok"
    assert repo.count() == 2  # point 2 preserved
    assert repo.get_traffic_point("madrid_pm:2") is not None


def test_retries_then_success():
    repo = InMemoryTrafficPointRepository()
    status = InMemorySourceStatusRepository()
    now = datetime(2026, 12, 26, 10, 0, tzinfo=timezone.utc)
    adapter = FakeAdapter([RuntimeError("boom"), [_point("1", now)]])
    svc = MadridTrafficIngestionService(traffic_repo=repo, source_status_repo=status, adapter=adapter, min_ratio_vs_previous=0.0, crs_confirmed=True)

    # speed up sleep by monkeypatching time.sleep
    import time as _time
    real_sleep = _time.sleep
    _time.sleep = lambda s: None
    try:
        st = svc.run_madrid_traffic_once()
    finally:
        _time.sleep = real_sleep
    assert st.lastRunStatus == "ok"
    assert adapter.calls == 2
    assert repo.count() == 1


def test_relative_guard_rejects_abnormally_small_catalog():
    repo = InMemoryTrafficPointRepository()
    status = InMemorySourceStatusRepository()
    now = datetime(2026, 12, 26, 10, 0, tzinfo=timezone.utc)
    adapter = FakeAdapter([
        [_point(str(i), now) for i in range(100)],
        [_point("1", now)],  # 1 < 70% of 100
    ])
    svc = MadridTrafficIngestionService(traffic_repo=repo, source_status_repo=status, adapter=adapter, min_ratio_vs_previous=0.7, crs_confirmed=True)

    st1 = svc.run_madrid_traffic_once()
    assert st1.lastRunStatus == "ok"
    assert repo.count() == 100

    st2 = svc.run_madrid_traffic_once()
    assert st2.lastRunStatus == "error"
    assert st2.lastError  # sanitized error code present
    # existing data preserved (no partial overwrite)
    assert repo.count() == 100
    assert repo.get_traffic_point("madrid_pm:50") is not None


def test_crs_not_confirmed_blocks_ingestion():
    repo = InMemoryTrafficPointRepository()
    status = InMemorySourceStatusRepository()
    now = datetime(2026, 12, 26, 10, 0, tzinfo=timezone.utc)
    adapter = FakeAdapter([[_point("1", now)]])
    svc = MadridTrafficIngestionService(traffic_repo=repo, source_status_repo=status, adapter=adapter, min_ratio_vs_previous=0.0, crs_confirmed=False)

    st = svc.run_madrid_traffic_once()
    assert st.lastRunStatus == "error"
    assert repo.count() == 0
    assert adapter.calls == 0


def test_lock_prevents_concurrent_run(monkeypatch):
    repo = InMemoryTrafficPointRepository()
    status = InMemorySourceStatusRepository()
    now = datetime(2026, 12, 26, 10, 0, tzinfo=timezone.utc)
    adapter = FakeAdapter([[_point("1", now)]])
    svc = MadridTrafficIngestionService(traffic_repo=repo, source_status_repo=status, adapter=adapter, min_ratio_vs_previous=0.0, crs_confirmed=True)

    assert svc._lock.acquire(blocking=False)
    try:
        with pytest.raises(AlreadyRunningError):
            svc.run_madrid_traffic_once()
    finally:
        svc._lock.release()
