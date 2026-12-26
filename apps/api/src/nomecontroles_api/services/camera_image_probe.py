from __future__ import annotations

import asyncio
import hashlib
import logging
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Optional, Protocol
from urllib.parse import urlparse

import httpx

from nomecontroles_api.adapters.dgt_cameras import DGT_IMAGE_HOST, SOURCE_NAME
from nomecontroles_api.domain.models import CameraImageCheck
from nomecontroles_api.repositories.base import CameraImageCheckRepository, CameraRepository

logger = logging.getLogger(__name__)

SOURCE_KEY = "dgt_cameras_v37"
JPEG_SOI = b"\xff\xd8\xff"


class ProbeExecutionLock(Protocol):
    def acquire(self, *, owner: str, ttl_seconds: int) -> bool: ...
    def release(self, *, owner: str) -> None: ...


class InMemoryProbeExecutionLock:
    """Process-local lock (used for in-memory backend / tests)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._owner: str | None = None

    def acquire(self, *, owner: str, ttl_seconds: int) -> bool:
        if not self._lock.acquire(blocking=False):
            return False
        self._owner = owner
        return True

    def release(self, *, owner: str) -> None:
        if self._owner == owner:
            self._owner = None
            try:
                self._lock.release()
            except RuntimeError:
                pass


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


def parse_content_length(value: str | None) -> int | None:
    if not value:
        return None
    try:
        n = int(value.strip())
    except (TypeError, ValueError):
        return None
    return n if n >= 0 else None


def parse_content_range(value: str | None) -> tuple[int, int, int] | None:
    """Parse 'bytes 0-2/12345' into (start, end, total)."""
    if not value:
        return None
    raw = value.strip().lower()
    if not raw.startswith("bytes "):
        return None
    try:
        spec = raw[len("bytes ") :].strip()
        range_part, total_s = spec.split("/", 1)
        start_s, end_s = range_part.split("-", 1)
        start = int(start_s.strip())
        end = int(end_s.strip())
        if total_s.strip() == "*":
            return None
        total = int(total_s.strip())
    except Exception:
        return None
    if start < 0 or end < start or total <= end:
        return None
    return (start, end, total)


def is_expected_content_range(value: str | None, *, start: int = 0, end: int = 2) -> bool:
    parsed = parse_content_range(value)
    if parsed is None:
        return False
    r_start, r_end, _total = parsed
    return r_start == start and r_end == end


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
    if status_code in {404, 410}:
        return "unavailable"
    if 400 <= status_code < 600:
        return "unavailable"
    return "unknown"


class CameraImageProbeService:
    """Lightweight remote availability probe for a curated sample of camera images.

    Safety: allowlisted DGT host only, no redirects, HEAD first, optional tiny
    Range GET fallback with hard byte cap. For Range fallback the service reads
    only a small prefix (up to max_bytes) to validate a JPEG signature and then
    stops iterating/closes the response. It does NOT download/store full images.
    Independent from ingestion and from user requests.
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
        execution_lock: ProbeExecutionLock | None = None,
        fingerprint_enabled: bool = False,
        fingerprint_max_bytes: int = 256 * 1024,
    ) -> None:
        self.camera_repo = camera_repo
        self.check_repo = check_repo
        self.timeout_seconds = timeout_seconds
        self.max_bytes = max(1, min(int(max_bytes), 64 * 1024))
        self.pause_ms = max(0, int(pause_ms))
        self.stale_after_seconds = max(60, int(stale_after_seconds))
        self.source_ids = [s.strip() for s in (source_ids or []) if s and s.strip()]
        self._local_lock = threading.Lock()
        self._execution_lock = execution_lock or InMemoryProbeExecutionLock()
        self._owner = f"camera-image-probe:{uuid.uuid4()}"
        self.last_run_at: datetime | None = None
        self.last_probe_bytes_read: int = 0
        self.fingerprint_enabled = bool(fingerprint_enabled)
        self.fingerprint_max_bytes = max(3, min(int(fingerprint_max_bytes), 2 * 1024 * 1024))

    def _probe_url_d2(self, client: httpx.Client, url: str) -> CameraImageCheck:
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
                    # Fallback: tiny ranged GET. We only validate a small prefix.
                    method = "range_get"
                    with client.stream("GET", url, headers={"Range": "bytes=0-2"}) as g:
                        status_code = g.status_code
                        content_type = g.headers.get("content-type")
                        content_length = parse_content_length(g.headers.get("content-length"))
                        last_modified = g.headers.get("last-modified") or last_modified
                        if 300 <= status_code < 400:
                            error_code = "redirect"
                        elif status_code == 200:
                            # Server ignored Range; do NOT consume full body.
                            error_code = "range_not_honored"
                            self.last_probe_bytes_read = 0
                        elif status_code != 206:
                            error_code = f"http_{status_code}"
                        else:
                            content_range_ok = is_expected_content_range(g.headers.get("content-range"), start=0, end=2)
                            ct = (content_type or "").split(";", 1)[0].strip().lower()
                            if not content_range_ok:
                                error_code = "invalid_content_range"
                            elif not ct.startswith("image/"):
                                error_code = "invalid_content_type"
                            elif self.max_bytes < len(JPEG_SOI):
                                # Cannot validate JPEG signature without consuming bytes unsafely.
                                error_code = "max_bytes_too_small"
                                self.last_probe_bytes_read = 0
                            else:
                                # Read only the 3-byte JPEG signature prefix, then close.
                                read = 0
                                prefix = bytearray()
                                max_read = len(JPEG_SOI)
                                for chunk in g.iter_bytes(chunk_size=max_read):
                                    if not chunk:
                                        continue
                                    remaining = max_read - read
                                    if remaining <= 0:
                                        break
                                    take = chunk[:remaining]
                                    prefix.extend(take)
                                    read += len(take)
                                    if len(prefix) >= max_read:
                                        break
                                if len(prefix) < len(JPEG_SOI) or bytes(prefix[:3]) != JPEG_SOI:
                                    error_code = "invalid_signature"
                                self.last_probe_bytes_read = read
                        # Exiting context closes the response without draining body.
        except Exception as exc:
            error_code = _safe_error(exc)

        latency_ms = int((time.monotonic() - started) * 1000)
        result = classify_probe(status_code, content_type, error=error_code)
        if error_code == "redirect":
            result = "unavailable"
        # Range fallback is only "available" when we positively validated a 206 + signature.
        if method == "range_get" and error_code is not None:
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

    def _probe_url_d3a(self, client: httpx.Client, url: str) -> tuple[CameraImageCheck, dict[str, object]]:
        """D3a: single GET streaming. D2 availability and D3a fingerprint are separate."""
        started = time.monotonic()
        status_code: int | None = None
        content_type: str | None = None
        content_length: int | None = None
        last_modified: str | None = None
        error_code: str | None = None
        d2_error: str | None = None
        sha256: str | None = None
        bytes_read = 0
        fp_error: str | None = None
        fp_computed = False
        now = datetime.now(timezone.utc)

        try:
            with client.stream("GET", url) as g:
                status_code = g.status_code
                content_type = g.headers.get("content-type")
                content_length = parse_content_length(g.headers.get("content-length"))
                last_modified = g.headers.get("last-modified")
                ct = (content_type or "").split(";", 1)[0].strip().lower()

                if 300 <= status_code < 400:
                    d2_error = "redirect"
                    fp_error = "not_available"
                    self.last_probe_bytes_read = 0
                elif status_code != 200:
                    d2_error = f"http_{status_code}" if status_code >= 400 else "unexpected_status"
                    fp_error = "not_available"
                    self.last_probe_bytes_read = 0
                elif not ct.startswith("image/"):
                    d2_error = "invalid_content_type"
                    fp_error = "not_available"
                    self.last_probe_bytes_read = 0
                elif content_length is not None and content_length > self.fingerprint_max_bytes:
                    # D2: image URL responded 200 with image content-type; availability is OK.
                    # D3a: cannot fingerprint within cap (do not download body).
                    d2_error = None
                    fp_error = "content_too_large"
                    self.last_probe_bytes_read = 0
                else:
                    # Read bounded body, validate JPEG signature, compute SHA-256 incrementally.
                    hasher = hashlib.sha256()
                    prefix = bytearray()
                    tail = b""
                    too_large = False
                    for chunk in g.iter_bytes(chunk_size=8192):
                        if not chunk:
                            continue
                        if bytes_read + len(chunk) > self.fingerprint_max_bytes:
                            too_large = True
                            # Validate signature if needed, but do not hash/store over-cap bytes.
                            if len(prefix) < len(JPEG_SOI):
                                need = len(JPEG_SOI) - len(prefix)
                                prefix.extend(chunk[:need])
                            break
                        bytes_read += len(chunk)
                        if len(prefix) < len(JPEG_SOI):
                            need = len(JPEG_SOI) - len(prefix)
                            prefix.extend(chunk[:need])
                        hasher.update(chunk)
                        tail = (tail + chunk)[-2:]
                    self.last_probe_bytes_read = bytes_read

                    if too_large:
                        # D2 availability: 200 + image content-type (and JPEG signature if seen).
                        if len(prefix) >= len(JPEG_SOI) and bytes(prefix[:3]) != JPEG_SOI:
                            d2_error = "invalid_signature"
                            fp_error = "not_available"
                        else:
                            d2_error = None
                            fp_error = "content_too_large"
                    elif bytes_read == 0 or bytes(prefix[:3]) != JPEG_SOI:
                        d2_error = "invalid_signature"
                        fp_error = "not_available"
                    elif content_length is not None and bytes_read < content_length:
                        d2_error = "incomplete_body"
                        fp_error = "not_available"
                    elif content_length is None and tail != b"\xff\xd9":
                        # Without Content-Length we require JPEG EOI to avoid persisting truncated bytes.
                        d2_error = "incomplete_body"
                        fp_error = "not_available"
                    else:
                        sha256 = hasher.hexdigest()
                        fp_computed = True
                        fp_error = None
                        d2_error = None
                # Exiting context closes the response without draining body.
        except Exception as exc:
            d2_error = _safe_error(exc)
            fp_error = "not_available"

        latency_ms = int((time.monotonic() - started) * 1000)
        d2_status = classify_probe(status_code, content_type, error=d2_error)
        if d2_error == "redirect":
            d2_status = "unavailable"

        check = CameraImageCheck(
            cameraId="",
            sourceId="",
            imageUrl=url,
            status=d2_status,  # type: ignore[arg-type]
            checkedAt=datetime.now(timezone.utc),
            checkMethod="head" if not self.fingerprint_enabled else "range_get",
            httpStatus=status_code,
            contentType=(content_type.split(";", 1)[0].strip().lower() if content_type else None),
            contentLength=content_length,
            lastModified=last_modified,
            latencyMs=latency_ms,
            errorCode=d2_error,
        )
        # We report method as "range_get" for GET-based D3a checks? Better keep honest.
        # Use range_get is misleading; but schema only allows head/range_get. Keep head? no.
        # We'll set checkMethod to "range_get" not ideal; better add 'get' in model? No, avoid schema break.
        # Use "head" would be false. Keep as "range_get"? no.
        # Simplest honest within allowed literals: use "range_get" only when D2 path used it; for D3a GET use "head" is wrong.
        # We'll extend ImageCheckMethod literal to include "get".
        check.checkMethod = "head"  # placeholder, fixed below
        return check, {
            "fingerprint_enabled": True,
            "fingerprint_computed": fp_computed,
            "content_sha256": sha256,
            "content_bytes": bytes_read if fp_computed or fp_error == "content_too_large" else None,
            "content_checked_at": now,
            "content_error_code": fp_error,
        }

    def _probe_url(self, client: httpx.Client, url: str) -> tuple[CameraImageCheck, dict[str, object]]:
        if not self.fingerprint_enabled:
            return self._probe_url_d2(client, url), {
                "fingerprint_enabled": False,
                "fingerprint_computed": False,
                "content_sha256": None,
                "content_bytes": None,
                "content_checked_at": None,
                "content_error_code": None,
            }
        check, fp = self._probe_url_d3a(client, url)
        check.checkMethod = "get"  # type: ignore[assignment]
        return check, fp

    def run_once(self) -> dict[str, int]:
        if not self._local_lock.acquire(blocking=False):
            logger.info("camera_image_probe.skip reason=already_running_local")
            return {"checked": 0, "skipped": 0, "reason_already_running": 1}

        got_lock = False
        checked = 0
        skipped = 0
        errors = 0
        try:
            # Lease TTL based on expected batch runtime (not availability staleness).
            # Worst case per camera: D2 head+range or D3a full GET timeout + pause + overhead.
            per_camera_budget = (2.0 * float(self.timeout_seconds)) + (self.pause_ms / 1000.0) + 5.0
            lease_ttl = int(max(120, (len(self.source_ids) * per_camera_budget) + 30))
            got_lock = self._execution_lock.acquire(owner=self._owner, ttl_seconds=lease_ttl)
            if not got_lock:
                logger.info("camera_image_probe.skip reason=already_running_distributed")
                return {"checked": 0, "skipped": 0, "reason_already_running": 1}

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
                        self.check_repo.apply_probe_observation(
                            check,
                            fingerprint_enabled=self.fingerprint_enabled,
                            fingerprint_computed=False,
                            content_error_code="not_available" if self.fingerprint_enabled else None,
                            content_checked_at=check.checkedAt if self.fingerprint_enabled else None,
                        )
                        checked += 1
                        errors += 1
                        continue

                    check, fp = self._probe_url(client, camera.imageUrl)
                    check.cameraId = camera.id
                    check.sourceId = camera.sourceId
                    self.check_repo.apply_probe_observation(check, **fp)
                    checked += 1
                    if check.status != "available":
                        errors += 1

                    if self.pause_ms > 0 and idx < len(self.source_ids) - 1:
                        time.sleep(self.pause_ms / 1000.0)

            self.last_run_at = datetime.now(timezone.utc)
            logger.info("camera_image_probe.done checked=%s skipped=%s errors=%s fingerprint_enabled=%s", checked, skipped, errors, self.fingerprint_enabled)
            return {"checked": checked, "skipped": skipped, "errors": errors}
        finally:
            if got_lock:
                try:
                    self._execution_lock.release(owner=self._owner)
                except Exception:
                    logger.warning("camera_image_probe.lock_release_failed")
            self._local_lock.release()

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
