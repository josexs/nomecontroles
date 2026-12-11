from __future__ import annotations

import asyncio
import logging
import threading
import time
from datetime import datetime, timezone
from typing import Optional

from nomecontroles_api.adapters.dgt_datex2 import DGTDatex2IncidentAdapter, SOURCE_KEY, SOURCE_NAME, SOURCE_URL
from nomecontroles_api.domain.models import SourceStatus, compute_freshness
from nomecontroles_api.repositories.base import IncidentRepository, SourceStatusRepository

logger = logging.getLogger(__name__)


class IngestionService:
    def __init__(
        self,
        *,
        incident_repo: IncidentRepository,
        source_status_repo: SourceStatusRepository,
        adapter: DGTDatex2IncidentAdapter,
        stale_after_seconds: int = 300,
    ) -> None:
        self.incident_repo = incident_repo
        self.source_status_repo = source_status_repo
        self.adapter = adapter
        self.stale_after_seconds = stale_after_seconds
        self._lock = threading.Lock()

    def run_dgt_incidents_once(self) -> SourceStatus:
        if not self._lock.acquire(blocking=False):
            existing = self.source_status_repo.get(SOURCE_KEY)
            if existing:
                logger.info("ingestion.skip source=%s reason=already_running", SOURCE_KEY)
                return existing
            return SourceStatus(
                sourceKey=SOURCE_KEY,
                name=SOURCE_NAME,
                url=SOURCE_URL,
                freshness="unavailable",
                staleAfterSeconds=self.stale_after_seconds,
                lastError="Ingestion already running",
                lastRunStatus="error",
            )

        started = time.monotonic()
        attempt_at = datetime.now(timezone.utc)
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
            await asyncio.to_thread(self.run_dgt_incidents_once)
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
