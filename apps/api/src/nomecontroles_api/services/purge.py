from __future__ import annotations

import asyncio
import logging
import threading
from datetime import datetime, timezone
from typing import Optional

from nomecontroles_api.domain.models import compute_freshness
from nomecontroles_api.repositories.base import IncidentRepository, SourceStatusRepository

logger = logging.getLogger(__name__)

# Only purge when the DGT incidents source has a successful last run and is not in error.
_DGT_SOURCE_KEY = "dgt_incidents_v37"


class IncidentPurgeService:
    """Controlled retention purge for incidents (independent of ingestion).

    Safety rules:
    - Never deletes current incidents.
    - Never deletes legacy records whose age cannot be determined safely.
    - Uses observedAt (unseen) / resolvedAt (resolved) only; never updatedAt.
    - Skips when source status indicates error/unknown safety (no successful
      run, error after success, or source freshness not live/stale).
    - Batched and idempotent; dry-run supported.
    - In-process lock prevents concurrent local runs.
    """

    def __init__(
        self,
        *,
        incident_repo: IncidentRepository,
        source_status_repo: SourceStatusRepository,
        fresh_after_seconds: int,
        unseen_retention_hours: int,
        resolved_retention_hours: int,
        batch_size: int = 500,
        dry_run: bool = False,
        coordination_lock: threading.Lock | None = None,
    ) -> None:
        self.incident_repo = incident_repo
        self.source_status_repo = source_status_repo
        self.fresh_after_seconds = fresh_after_seconds
        self.unseen_retention_hours = unseen_retention_hours
        self.resolved_retention_hours = resolved_retention_hours
        self.batch_size = max(1, int(batch_size))
        self.dry_run = dry_run
        # Shared lock coordinates ingestion and purge for the same source.
        # One lock makes the "is other running?" check and acquisition atomic.
        self._lock = coordination_lock or threading.Lock()
        self.last_result: dict[str, int | str] | None = None

    def _source_is_safe(self, *, now: datetime) -> tuple[bool, str]:
        src = self.source_status_repo.get(_DGT_SOURCE_KEY)
        if src is None:
            return False, "source_status_missing"
        if src.lastRunStatus == "error":
            return False, "last_run_error"
        if src.lastSuccessAt is None:
            return False, "no_successful_ingestion"
        # If there was an error after the last success, be conservative.
        if src.lastErrorAt is not None and src.lastSuccessAt is not None and src.lastErrorAt > src.lastSuccessAt:
            return False, "error_after_last_success"
        # A stale/unavailable freshness means we have not observed the source
        # recently enough to trust absence-based lifecycle decisions. Do not
        # purge on the basis of an old "ok" run alone.
        freshness = compute_freshness(
            last_success_at=src.lastSuccessAt,
            stale_after_seconds=src.staleAfterSeconds,
            now=now,
        )
        if freshness != "live":
            return False, f"source_not_fresh:{freshness}"
        return True, "ok"

    def run_once(self, *, now: Optional[datetime] = None) -> dict[str, int | str]:
        if not self._lock.acquire(blocking=False):
            logger.info("incidents.purge.skip reason=already_running")
            return {"skipped": 1, "reason": "already_running", "deleted": 0, "examined": 0}

        try:
            moment = now or datetime.now(timezone.utc)
            safe, reason = self._source_is_safe(now=moment)
            if not safe:
                logger.info("incidents.purge.skip reason=%s dry_run=%s", reason, self.dry_run)
                result: dict[str, int | str] = {
                    "skipped": 1,
                    "reason": reason,
                    "deleted": 0,
                    "examined": 0,
                    "dry_run": 1 if self.dry_run else 0,
                }
                self.last_result = result
                return result
            logger.info(
                "incidents.purge.start dry_run=%s batch_size=%s unseen_retention_h=%s resolved_retention_h=%s fresh_after_s=%s",
                self.dry_run,
                self.batch_size,
                self.unseen_retention_hours,
                self.resolved_retention_hours,
                self.fresh_after_seconds,
            )
            counts = self.incident_repo.purge_incidents(
                now=moment,
                fresh_after_seconds=self.fresh_after_seconds,
                unseen_retention_hours=self.unseen_retention_hours,
                resolved_retention_hours=self.resolved_retention_hours,
                batch_size=self.batch_size,
                dry_run=self.dry_run,
            )
            out: dict[str, int | str] = {"skipped": 0, "reason": "ok", **counts}
            self.last_result = out
            logger.info(
                "incidents.purge.done dry_run=%s examined=%s eligible_unseen=%s eligible_resolved=%s deleted=%s",
                self.dry_run,
                counts.get("examined", 0),
                counts.get("eligible_unseen", 0),
                counts.get("eligible_resolved", 0),
                counts.get("deleted", 0),
            )
            return out
        except Exception as exc:
            logger.error("incidents.purge.error error_type=%s", type(exc).__name__)
            result = {"skipped": 0, "reason": "error", "error_type": type(exc).__name__, "deleted": 0, "examined": 0}
            self.last_result = result
            return result
        finally:
            self._lock.release()

    async def run_periodic(self, interval_seconds: int, stop_event: Optional[asyncio.Event] = None) -> None:
        interval = max(60, int(interval_seconds))
        logger.info("incidents.purge.loop.start interval_seconds=%s dry_run=%s", interval, self.dry_run)
        while True:
            try:
                await asyncio.to_thread(self.run_once)
            except Exception:
                logger.exception("incidents.purge.loop.unexpected_error")
            if stop_event is not None:
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=interval)
                    logger.info("incidents.purge.loop.stop")
                    return
                except asyncio.TimeoutError:
                    continue
            else:
                await asyncio.sleep(interval)
