from __future__ import annotations

import asyncio
import logging
import threading
import time
from datetime import datetime, timezone
from typing import Optional

from nomecontroles_api.adapters.dgt_datex2 import DGTDatex2IncidentAdapter, SOURCE_KEY, SOURCE_NAME, SOURCE_URL
from nomecontroles_api.domain.models import IngestionRun, RunTrigger, SourceStatus, compute_freshness
from nomecontroles_api.repositories.base import IncidentRepository, IngestionRunRepository, SourceStatusRepository

logger = logging.getLogger(__name__)


class AlreadyRunningError(Exception):
    """Raised when an ingestion starts while the same source is already running.

    Callers that overlap by design (periodic loops) catch it and skip the
    cycle; callers that require exclusivity (manual admin triggers) map it
    to HTTP 409.
    """


def _new_run(
    *,
    source_key: str,
    source_name: str,
    trigger: RunTrigger,
    started_at: datetime,
    run_id: str | None = None,
) -> IngestionRun:
    import uuid as _uuid

    return IngestionRun(
        id=run_id or _uuid.uuid4().hex,
        sourceKey=source_key,
        sourceName=source_name,
        trigger=trigger,
        startedAt=started_at,
    )


def _save_run_quietly(run_repo: IngestionRunRepository | None, run: IngestionRun) -> None:
    """Persist a run record without ever breaking the ingestion itself."""
    if run_repo is None:
        return
    try:
        run_repo.save_run(run)
    except Exception as exc:
        logger.warning(
            "ingestion.run_record_failed source=%s error_type=%s",
            run.sourceKey,
            type(exc).__name__,
        )


def _finish_run_ok(run: IngestionRun, *, records: list, counts: dict, finished_at: datetime) -> None:
    run.status = "ok"
    run.finishedAt = finished_at
    run.durationMs = int((finished_at - run.startedAt).total_seconds() * 1000)
    run.recordsProcessed = len(records)
    inserted = counts.get("inserted")
    updated = counts.get("updated")
    run.recordsInserted = inserted if isinstance(inserted, int) else None
    run.recordsUpdated = updated if isinstance(updated, int) else None


def _finish_run_error(run: IngestionRun, exc: Exception, finished_at: datetime) -> None:
    run.status = "error"
    run.finishedAt = finished_at
    run.durationMs = int((finished_at - run.startedAt).total_seconds() * 1000)
    run.error = _safe_error(exc)


class IngestionService:
    def __init__(
        self,
        *,
        incident_repo: IncidentRepository,
        source_status_repo: SourceStatusRepository,
        adapter: DGTDatex2IncidentAdapter,
        stale_after_seconds: int = 300,
        run_repo: Optional[IngestionRunRepository] = None,
        coordination_lock: threading.Lock | None = None,
    ) -> None:
        self.incident_repo = incident_repo
        self.source_status_repo = source_status_repo
        self.adapter = adapter
        self.stale_after_seconds = stale_after_seconds
        self.run_repo = run_repo
        # Shared lock coordinates ingestion and purge for the same source.
        # Using one lock makes the "is other running?" check and acquisition
        # atomic (no TOCTOU window).
        self._lock = coordination_lock or threading.Lock()
        self.last_run: IngestionRun | None = None

    def run_dgt_incidents_once(self, *, trigger: RunTrigger = "scheduled", run_id: str | None = None) -> SourceStatus:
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
            incidents = None
            for attempt in range(3):
                try:
                    incidents = self.adapter.fetch_and_parse(observed_at=attempt_at)
                    last_exc = None
                    break
                except Exception as exc:  # retry on fetch/parse errors
                    last_exc = exc
                    if attempt < 2:
                        backoff = 2 * (attempt + 1)
                        logger.warning("ingestion.retry source=%s attempt=%s backoff_s=%s error=%s", SOURCE_KEY, attempt + 1, backoff, type(exc).__name__)
                        time.sleep(backoff)
            if last_exc is not None or incidents is None:
                raise last_exc or RuntimeError("Unknown ingestion error")
            # Traceability (T3): every incident observed in this execution
            # carries the execution's own run id. It is the same `run`
            # object recorded in ingestion_runs, so both share the
            # identifier by construction — no second id is generated.
            # Retries reuse it (created once, before the retry loop);
            # failures raise before this point, attributing nothing.
            for inc in incidents:
                inc.lastRunId = run.id
            counts = self.incident_repo.upsert_incidents(SOURCE_KEY, incidents)
            seen_ids = {i.sourceId for i in incidents}
            # Conservative integrity policy:
            # The DGT DATEX2 SituationPublication snapshot has no record count/checksum
            # or completeness marker we can verify. A well-formed XML response may still
            # be partial. Therefore we DO NOT mark missing incidents as cleared based on
            # absence from a feed. We only upsert incidents observed in this fetch.
            # Incidents not seen again will become stale by observedAt/freshness rules.
            cleared = 0
            logger.info(
                "ingestion.clear_skipped source=%s reason=completeness_not_provable seen=%s",
                SOURCE_KEY,
                len(seen_ids),
            )
            duration_ms = int((time.monotonic() - started) * 1000)
            finished_at = datetime.now(timezone.utc)
            _finish_run_ok(run, records=incidents, counts=counts, finished_at=finished_at)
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
                lastRecordCount=len(incidents),
                lastDurationMs=duration_ms,
                lastRunStatus="ok",
                freshness=compute_freshness(last_success_at=attempt_at, stale_after_seconds=self.stale_after_seconds, now=attempt_at),
                staleAfterSeconds=self.stale_after_seconds,
            )
            self.source_status_repo.upsert(status)
            logger.info(
                "ingestion.success source=%s records=%s inserted=%s updated=%s cleared=%s duration_ms=%s",
                SOURCE_KEY,
                len(incidents),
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
        interval = max(10, int(interval_seconds))
        logger.info("ingestion.loop.start source=%s interval_seconds=%s", SOURCE_KEY, interval)
        while True:
            try:
                await asyncio.to_thread(self.run_dgt_incidents_once)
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


def _safe_error(exc: Exception) -> str:
    """Return a stable, non-sensitive error code/message for storage and API responses.

    Never include raw exception messages: HTTP client errors may contain URLs with
    credentials or query secrets.
    """
    try:
        import httpx  # local import to keep module surface small
    except Exception:  # pragma: no cover
        httpx = None  # type: ignore

    if httpx is not None:
        if isinstance(exc, httpx.TimeoutException):
            return "timeout"
        if isinstance(exc, httpx.HTTPStatusError):
            status = exc.response.status_code if getattr(exc, "response", None) is not None else None
            if isinstance(status, int):
                return f"http_error:{status}"
            return "http_error"
        if isinstance(exc, httpx.RequestError):
            return "connection_error"

    if isinstance(exc, TimeoutError):
        return "timeout"
    if isinstance(exc, ValueError):
        msg = str(exc).lower()
        if "too large" in msg or "exceeds" in msg and "bytes" in msg:
            return "payload_too_large"
        if "invalid xml" in msg or "parse produced 0 incidents" in msg or "xml" in msg:
            return "invalid_xml"
        return "validation_error"
    return "internal_error"
