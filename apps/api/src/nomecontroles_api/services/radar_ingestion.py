from __future__ import annotations

import asyncio
import logging
import threading
import time
from datetime import datetime, timezone
from typing import Optional

from nomecontroles_api.adapters.dgt_radars import DGTRadarAdapter, SOURCE_KEY, SOURCE_NAME, SOURCE_URL
from nomecontroles_api.domain.models import RunTrigger, SourceStatus, compute_freshness
from nomecontroles_api.repositories.base import IngestionRunRepository, SourceStatusRepository, SpeedControlRepository
from nomecontroles_api.services.ingestion import (
    AlreadyRunningError,
    _finish_run_error,
    _finish_run_ok,
    _new_run,
    _safe_error,
    _save_run_quietly,
)

logger = logging.getLogger(__name__)


class RadarIngestionService:
    """One-shot/periodic ingestion for the DGT published speed-control catalog.

    Same conservative integrity policy as incidents/cameras: the
    PredefinedLocationsPublication snapshot carries no verifiable completeness
    marker, so locations missing from a fetch are NOT deleted. Only observed
    locations are upserted; the rest age to ``stale`` via ``observedAt``
    freshness rules.
    """

    def __init__(
        self,
        *,
        speed_control_repo: SpeedControlRepository,
        source_status_repo: SourceStatusRepository,
        adapter: DGTRadarAdapter,
        stale_after_seconds: int = 172800,
        run_repo: IngestionRunRepository | None = None,
    ) -> None:
        self.speed_control_repo = speed_control_repo
        self.source_status_repo = source_status_repo
        self.adapter = adapter
        self.stale_after_seconds = stale_after_seconds
        self.run_repo: IngestionRunRepository | None = run_repo
        self._lock = threading.Lock()
        self.last_run = None

    def run_dgt_radars_once(self, *, trigger: RunTrigger = "scheduled", run_id: str | None = None) -> SourceStatus:
        if not self._lock.acquire(blocking=False):
            logger.info("ingestion.skip source=%s reason=already_running", SOURCE_KEY)
            raise AlreadyRunningError(SOURCE_KEY)

        started = time.monotonic()
        attempt_at = datetime.now(timezone.utc)
        run = _new_run(
            source_key=SOURCE_KEY, source_name=SOURCE_NAME, trigger=trigger, started_at=attempt_at, run_id=run_id
        )
        self.last_run = run
        _save_run_quietly(self.run_repo, run)
        try:
            logger.info("ingestion.start source=%s", SOURCE_KEY)
            last_exc: Exception | None = None
            controls = None
            for attempt in range(3):
                try:
                    controls = self.adapter.fetch_and_parse(observed_at=attempt_at)
                    last_exc = None
                    break
                except Exception as exc:  # retry on fetch/parse errors
                    last_exc = exc
                    if attempt < 2:
                        backoff = 2 * (attempt + 1)
                        logger.warning("ingestion.retry source=%s attempt=%s backoff_s=%s error=%s", SOURCE_KEY, attempt + 1, backoff, type(exc).__name__)
                        time.sleep(backoff)
            if last_exc is not None or controls is None:
                raise last_exc or RuntimeError("Unknown ingestion error")
            counts = self.speed_control_repo.upsert_speed_controls(SOURCE_KEY, controls)
            seen_ids = {c.sourceId for c in controls}
            # Conservative integrity policy: no completeness marker exists, so
            # never delete locations missing from a fetch.
            cleared = 0
            logger.info(
                "ingestion.clear_skipped source=%s reason=completeness_not_provable seen=%s",
                SOURCE_KEY,
                len(seen_ids),
            )
            duration_ms = int((time.monotonic() - started) * 1000)
            finished_at = datetime.now(timezone.utc)
            _finish_run_ok(run, records=controls, counts=counts, finished_at=finished_at)
            self.last_run = run
            _save_run_quietly(self.run_repo, run)

            status = SourceStatus(
                sourceKey=SOURCE_KEY,
                name=SOURCE_NAME,
                kind="official",
                url=SOURCE_URL,
                enabled=True,
                lastAttemptAt=attempt_at,
                lastSuccessAt=attempt_at,
                lastErrorAt=None,
                lastError=None,
                lastRecordCount=len(controls),
                lastDurationMs=duration_ms,
                lastRunStatus="ok",
                freshness=compute_freshness(last_success_at=attempt_at, stale_after_seconds=self.stale_after_seconds, now=attempt_at),
                staleAfterSeconds=self.stale_after_seconds,
            )
            self.source_status_repo.upsert(status)
            logger.info(
                "ingestion.success source=%s records=%s inserted=%s updated=%s cleared=%s duration_ms=%s",
                SOURCE_KEY,
                len(controls),
                counts.get("inserted", 0),
                counts.get("updated", 0),
                cleared,
                duration_ms,
            )
            return status
        except Exception as exc:
            duration_ms = int((time.monotonic() - started) * 1000)
            finished_at = datetime.now(timezone.utc)
            _finish_run_error(run, exc, finished_at)
            self.last_run = run
            _save_run_quietly(self.run_repo, run)
            prev = self.source_status_repo.get(SOURCE_KEY)
            status = SourceStatus(
                sourceKey=SOURCE_KEY,
                name=SOURCE_NAME,
                kind="official",
                url=SOURCE_URL,
                enabled=True,
                lastAttemptAt=attempt_at,
                lastSuccessAt=prev.lastSuccessAt if prev else None,
                lastErrorAt=attempt_at,
                lastError=_safe_error(exc),
                lastRecordCount=prev.lastRecordCount if prev else None,
                lastDurationMs=duration_ms,
                lastRunStatus="error",
                freshness=compute_freshness(
                    last_success_at=prev.lastSuccessAt if prev else None,
                    stale_after_seconds=self.stale_after_seconds,
                    now=attempt_at,
                ),
                staleAfterSeconds=self.stale_after_seconds,
            )
            self.source_status_repo.upsert(status)
            logger.error(
                "ingestion.error source=%s duration_ms=%s error_type=%s error_code=%s",
                SOURCE_KEY,
                duration_ms,
                type(exc).__name__,
                _safe_error(exc),
            )
            return status
        finally:
            self._lock.release()

    async def run_periodic(self, interval_seconds: int, stop_event: Optional[asyncio.Event] = None) -> None:
        interval = max(60, int(interval_seconds))
        logger.info("ingestion.loop.start source=%s interval_seconds=%s", SOURCE_KEY, interval)
        while True:
            # Off the event loop: a catalog fetch with retries/backoff must
            # never stall serving requests.
            try:
                await asyncio.to_thread(self.run_dgt_radars_once)
            except AlreadyRunningError:
                # Overlap with a manual trigger: skip this cycle, keep polling.
                logger.info("ingestion.skip source=%s reason=already_running", SOURCE_KEY)
            if stop_event is not None:
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=interval)
                    logger.info("ingestion.loop.stop source=%s", SOURCE_KEY)
                    return
                except asyncio.TimeoutError:
                    continue
            else:
                await asyncio.sleep(interval)
