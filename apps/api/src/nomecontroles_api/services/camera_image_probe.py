from __future__ import annotations

import asyncio
import logging
import threading
import time
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import urlparse

import httpx

from nomecontroles_api.adapters.dgt_cameras import DGT_IMAGE_HOST, SOURCE_NAME
from nomecontroles_api.domain.models import CameraImageCheck
from nomecontroles_api.repositories.base import CameraImageCheckRepository, CameraRepository

logger = logging.getLogger(__name__)

SOURCE_KEY = "dgt_cameras_v37"


def _safe_error(exc: Exception) -> str:
    name = type(exc).__name__
    return name[:80]


def is_allowed_dgt_image_url(value: str | None) -> bool:
    if not value:
        return False
    candidate = value.strip()
    if not candidate or any(ch.isspace() for ch in candidate):
        return False
    try:
        parsed = urlparse(candidate)
    except ValueError:
        return False
    if parsed.scheme != "https":
        return False
    if (parsed.hostname or "") != DGT_IMAGE_HOST:
        return False
    if parsed.username or parsed.password:
        return False
    try:
        if parsed.port is not None:
            return False
    except ValueError:
        return False
    return True


def classify_probe(status_code: int | None, content_type: str | None, *, error: str | None = None) -> str:
    if error:
        return "unavailable"
    if status_code is None:
        return "unavailable"
    if 200 <= status_code < 300:
        ct = (content_type or "").split(";", 1)[0].strip().lower()
        if ct.startswith("image/"):
            return "available"
        return "unavailable"
    if status_code == 404 or status_code == 410:
        return "unavailable"
    if 400 <= status_code < 600:
        return "unavailable"
    return "unknown"


def parse_content_length(value: str | None) -> int | None:
    if not value:
        return None
    try:
        n = int(value.strip())
    except (TypeError, ValueError):
        return None
    return n if n >= 0 else None


class CameraImageProbeService:
    """Lightweight remote availability probe for a curated sample of camera images.

    Safety: allowlisted DGT host only, no redirects, HEAD first, optional tiny
    Range GET fallback with hard byte cap, no full image body reads, no storage
    of image bytes. Independent from ingestion and from user requests.
    """

    def __init__(
        self,
        *,
        camera_repo: CameraRepository,
        check_repo: CameraImageCheckRepository,
        timeout_seconds: float = 8.0,
        max_bytes: int = 4096,
        pause_ms: int = 300,
        stale_after_seconds: int = 3600,
        source_ids: list[str] | None = None,
    ) -> None:
        self.camera_repo = camera_repo
        self.check_repo = check_repo
        self.timeout_seconds = timeout_seconds
        self.max_bytes = max(256, min(int(max_bytes), 64 * 1024))
        self.pause_ms = max(0, int(pause_ms))
        self.stale_after_seconds = max(60, int(stale_after_seconds))
        self.source_ids = [s.strip() for s in (source_ids or []) if s and s.strip()]
        self._lock = threading.Lock()
        self.last_run_at: datetime | None = None

    def _build_check(self, *, camera_id: str, source_id: str, image_url: str) -> CameraImageCheck:
        return CameraImageCheck(cameraId=camera_id, sourceId=source_id, imageUrl=image_url)

    def _probe_url(self, client: httpx.Client, url: str) -> CameraImageCheck:
        started = time.monotonic()
        method: str = "head"
        status_code: int | None = None
        content_type: str | None = None
        content_length: int | None = None
        last_modified: str | None = None
        error_code: str | None = None

        try:
            resp = client.request("HEAD", url)
            status_code = resp.status_code
            # Do not follow redirects; treat as unavailable/untrusted.
            if 300 <= status_code < 400:
                error_code = "redirect"
            else:
                content_type = resp.headers.get("content-type")
                content_length = parse_content_length(resp.headers.get("content-length"))
                last_modified = resp.headers.get("last-modified")
                if status_code in {405, 501}:
                    # Fallback: tiny ranged GET, streamed with hard cap.
                    method = "range_get"
                    with client.stream("GET", url, headers={"Range": "bytes=0-2"}) as g:
                        status_code = g.status_code
                        if 300 <= status_code < 400:
                            error_code = "redirect"
                            content_type = None
                            content_length = None
                        else:
                            content_type = g.headers.get("content-type")
                            content_length = parse_content_length(g.headers.get("content-length"))
                            last_modified = g.headers.get("last-modified") or last_modified
                            read = 0
                            for chunk in g.iter_bytes(chunk_size=256):
                                read += len(chunk)
                                if read > self.max_bytes:
                                    # Safety cap: stop reading immediately.
                                    break
        except Exception as exc:
            error_code = _safe_error(exc)

        latency_ms = int((time.monotonic() - started) * 1000)
        result = classify_probe(status_code, content_type, error=error_code)
        # A redirect is never considered available.
        if error_code == "redirect":
            result = "unavailable"
        return CameraImageCheck(
            cameraId="",
            sourceId="",
            imageUrl=url,
            status=result,  # type: ignore[arg-type]
            checkedAt=datetime.now(timezone.utc),
            checkMethod=method,  # type: ignore[arg-type]
            httpStatus=status_code,
            contentType=(content_type.split(";", 1)[0].strip().lower() if content_type else None),
            contentLength=content_length,
            lastModified=last_modified,
            latencyMs=latency_ms,
            errorCode=error_code,
        )

    def run_once(self) -> dict[str, int]:
        if not self._lock.acquire(blocking=False):
            logger.info("camera_image_probe.skip reason=already_running")
            return {"checked": 0, "skipped": 0, "reason_already_running": 1}

        checked = 0
        skipped = 0
        errors = 0
        try:
            with httpx.Client(
                timeout=self.timeout_seconds,
                follow_redirects=False,
                headers={"User-Agent": "nomecontroles-api/0.1 (+https://github.com/josexs/nomecontroles)"},
            ) as client:
                for idx, source_id in enumerate(self.source_ids):
                    camera = self.camera_repo.get_camera_by_source_id(SOURCE_NAME, source_id)
                    if camera is None or not camera.imageUrl:
                        skipped += 1
                        continue
                    if not is_allowed_dgt_image_url(camera.imageUrl):
                        # Never probe non-allowlisted URLs.
                        check = CameraImageCheck(
                            cameraId=camera.id,
                            sourceId=camera.sourceId,
                            imageUrl=camera.imageUrl,
                            status="unavailable",
                            checkedAt=datetime.now(timezone.utc),
                            checkMethod="head",
                            errorCode="url_not_allowed",
                        )
                        self.check_repo.upsert(check)
                        checked += 1
                        errors += 1
                        continue

                    check = self._probe_url(client, camera.imageUrl)
                    check.cameraId = camera.id
                    check.sourceId = camera.sourceId
                    self.check_repo.upsert(check)
                    checked += 1
                    if check.status != "available":
                        errors += 1

                    if self.pause_ms > 0 and idx < len(self.source_ids) - 1:
                        time.sleep(self.pause_ms / 1000.0)

            self.last_run_at = datetime.now(timezone.utc)
            logger.info("camera_image_probe.done checked=%s skipped=%s errors=%s", checked, skipped, errors)
            return {"checked": checked, "skipped": skipped, "errors": errors}
        finally:
            self._lock.release()

    async def run_periodic(self, interval_seconds: int, stop_event: Optional[asyncio.Event] = None) -> None:
        interval = max(60, int(interval_seconds))
        logger.info("camera_image_probe.loop.start interval_seconds=%s sample_size=%s", interval, len(self.source_ids))
        while True:
            try:
                await asyncio.to_thread(self.run_once)
            except Exception:
                logger.exception("camera_image_probe.loop.error")
            if stop_event is not None:
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=interval)
                    logger.info("camera_image_probe.loop.stop")
                    return
                except asyncio.TimeoutError:
                    continue
            else:
                await asyncio.sleep(interval)
