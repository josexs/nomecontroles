from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
from typing import Optional

from nomecontroles_api.domain.models import (
    INCIDENT_CURRENT_THRESHOLD_SECONDS,
    Camera,
    CameraImageCheck,
    Incident,
    IngestionRun,
    SourceStatus,
    SpeedControl,
    TrafficPoint,
    compute_lifecycle,
)
from nomecontroles_api.repositories.merge import merge_incident_docs


_ROMAN_ROAD_NUMERALS = ("VIII", "VII", "III", "IX", "IV", "VI", "II", "X", "V", "I")


def _parse_road_id(value: str) -> tuple[str, str, str] | None:
    """Parse a road identifier into (prefix, number_token, suffix).

    Supports numeric ids (A-6, M-506, A-92M) and a closed roman set
    (N-I..N-X). Returns None when not a recognized road identifier.
    """
    import re
    raw = (value or "").strip().upper().replace(" ", "").replace("-", "")
    m = re.fullmatch(r"([A-Z]{1,3})(\d{1,4})([A-Z]?)", raw)
    if m:
        return m.group(1), m.group(2), m.group(3)
    # Roman numerals (closed set), longest-first to avoid prefix ambiguity.
    for roman in _ROMAN_ROAD_NUMERALS:
        if raw.endswith(roman):
            prefix = raw[: -len(roman)]
            if re.fullmatch(r"[A-Z]{1,3}", prefix):
                return prefix, roman, ""
    return None


def _normalize_road_id(value: str) -> str | None:
    """Normalize a road identifier for exact matching (A-6/A6/a 6 -> A-6)."""
    parsed = _parse_road_id(value)
    if not parsed:
        return None
    prefix, num, suffix = parsed
    return f"{prefix}-{num}{suffix}"


def _road_query_regex(q: str):
    """Boundary-safe regex for road identifiers.

    Matches the normalized road token without matching a different number
    (e.g. A-6 must not match A-66, N-II must not match N-III).
    """
    import re
    parsed = _parse_road_id(q)
    if not parsed:
        return None
    prefix, num, suffix = parsed
    sep = r"[- ]?"
    return re.compile(rf"(^|[^A-Z0-9]){re.escape(prefix)}{sep}{re.escape(num)}{re.escape(suffix)}(?![0-9A-Z])", re.IGNORECASE)


def _match_text(items: list, q: Optional[str], fields: list[str]) -> list:
    """Case-insensitive match over the given model fields.

    Blank queries match everything (no filter). Field values may be None.
    For road-identifier queries, road field uses boundary-safe matching so
    A-6 does not match A-66/A-67.
    """
    if not q or not q.strip():
        return items
    needle = q.strip().lower()
    road_re = _road_query_regex(q)
    out = []
    for item in items:
        for field in fields:
            value = getattr(item, field, None)
            if not value:
                continue
            text = str(value)
            if road_re:
                # Road-identifier query: boundary-safe match prevents A-6 matching A-66.
                if road_re.search(text):
                    out.append(item)
                    break
            elif needle in text.lower():
                out.append(item)
                break
    return out


def _as_aware_or_min(value: Optional[datetime]) -> datetime:
    """Sort key: naive datetimes read as UTC, missing as oldest possible."""
    if value is None:
        return datetime.min.replace(tzinfo=timezone.utc)
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


class InMemoryIncidentRepository:
    def __init__(self) -> None:
        self._items: dict[str, Incident] = {}  # key: source|sourceId

    def _key(self, source_name: str, source_id: str) -> str:
        return f"{source_name}|{source_id}"
    def upsert_incidents(self, source_key: str, incidents: list[Incident]) -> dict[str, int]:
        inserted = 0
        updated = 0
        for inc in incidents:
            # Same conservative merge as MongoDB (see merge_incident_docs):
            # the incoming model is merged over the stored one so valid
            # fields survive incomplete re-observations.
            k = self._key(inc.source.name, inc.sourceId)
            existing = self._items.get(k)
            old_doc = existing.model_dump(mode="python") if existing is not None else None
            merged, is_insert = merge_incident_docs(old_doc, inc.model_dump(mode="python"))
            self._items[k] = Incident.model_validate(merged)
            if is_insert:
                inserted += 1
            else:
                updated += 1
        return {"inserted": inserted, "updated": updated, "total": len(incidents)}

    def list_incidents(
        self,
        *,
        road: Optional[str] = None,
        province: Optional[str] = None,
        category: Optional[str] = None,
        severity: Optional[str] = None,
        status: Optional[str] = None,
        q: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
        lifecycle: Optional[str] = None,
        lifecycle_now: Optional[datetime] = None,
        fresh_after_seconds: int | None = None,
        observed_after: Optional[datetime] = None,
        observed_before: Optional[datetime] = None,
        resolved: Optional[bool] = None,
        sort: str = "observed",
    ) -> tuple[list[Incident], int]:
        items = list(self._items.values())
        if road:
            r = road.lower()
            items = [i for i in items if i.road.lower() == r or r in i.road.lower()]
        if province:
            p = province.lower()
            items = [i for i in items if (i.province or "").lower() == p]
        if category:
            items = [i for i in items if i.category == category]
        if severity:
            items = [i for i in items if i.severity == severity]
        if status:
            items = [i for i in items if i.status == status]
        items = _match_text(items, q, ["road", "title", "description", "location", "province", "municipality"])
        now = lifecycle_now or datetime.now(timezone.utc)
        if observed_after is not None:
            after = _as_aware_or_min(observed_after)
            items = [i for i in items if i.observedAt is not None and _as_aware_or_min(i.observedAt) >= after]
        if observed_before is not None:
            before = _as_aware_or_min(observed_before)
            items = [i for i in items if i.observedAt is not None and _as_aware_or_min(i.observedAt) <= before]
        if resolved is True:
            items = [i for i in items if i.resolvedAt is not None]
        elif resolved is False:
            items = [i for i in items if i.resolvedAt is None]
        if lifecycle is not None:
            # Exact by construction: the domain function itself decides.
            items = [
                i
                for i in items
                if compute_lifecycle(
                    status=i.status,
                    observed_at=i.observedAt,
                    resolved_at=i.resolvedAt,
                    now=now,
                    fresh_after_seconds=(INCIDENT_CURRENT_THRESHOLD_SECONDS if fresh_after_seconds is None else int(fresh_after_seconds)),
                )
                == lifecycle
            ]
        if sort == "updated":
            items.sort(key=lambda i: i.id)
            items.sort(key=lambda i: (i.updatedAt or i.reportedAt or datetime.min.replace(tzinfo=timezone.utc)), reverse=True)
        else:
            items.sort(key=lambda i: i.id)
            items.sort(key=lambda i: (_as_aware_or_min(i.observedAt), _as_aware_or_min(i.reportedAt)), reverse=True)
        total = len(items)
        return [deepcopy(i) for i in items[offset : offset + limit]], total

    def get_incident(self, incident_id: str) -> Optional[Incident]:
        for item in self._items.values():
            if item.id == incident_id:
                return deepcopy(item)
        return None

    def count(self) -> int:
        return len(self._items)

    def purge_incidents(
        self,
        *,
        now: datetime,
        fresh_after_seconds: int,
        unseen_retention_hours: int,
        resolved_retention_hours: int,
        batch_size: int = 500,
        dry_run: bool = False,
    ) -> dict[str, int]:
        now = now if now.tzinfo else now.replace(tzinfo=timezone.utc)
        fresh_cutoff = now.timestamp() - int(fresh_after_seconds)
        unseen_cutoff = now.timestamp() - int(unseen_retention_hours) * 3600
        resolved_cutoff = now.timestamp() - int(resolved_retention_hours) * 3600
        candidates = []
        for k, item in self._items.items():
            resolved_at = item.resolvedAt
            observed_at = item.observedAt
            if resolved_at is not None:
                ra = resolved_at if resolved_at.tzinfo else resolved_at.replace(tzinfo=timezone.utc)
                if ra.timestamp() < resolved_cutoff:
                    candidates.append((k, "resolved"))
                continue
            # unseen: needs a known observation age; legacy without observedAt is kept
            if observed_at is None:
                continue
            oa = observed_at if observed_at.tzinfo else observed_at.replace(tzinfo=timezone.utc)
            if oa.timestamp() < unseen_cutoff:
                # never purge current (active + within freshness) - defensive
                if item.status == "active" and oa.timestamp() >= fresh_cutoff:
                    continue
                candidates.append((k, "unseen"))
        # deterministic batch selection
        candidates.sort(key=lambda kv: kv[0])
        batch = candidates[: max(1, int(batch_size))]
        deleted = 0
        if not dry_run:
            for k, _kind in batch:
                item = self._items.get(k)
                if item is None:
                    continue
                # Re-validate eligibility at delete time (race: item may have been
                # re-observed/changed since selection).
                resolved_at = item.resolvedAt
                observed_at = item.observedAt
                eligible = False
                if resolved_at is not None:
                    ra = resolved_at if resolved_at.tzinfo else resolved_at.replace(tzinfo=timezone.utc)
                    eligible = ra.timestamp() < resolved_cutoff
                elif observed_at is not None:
                    oa = observed_at if observed_at.tzinfo else observed_at.replace(tzinfo=timezone.utc)
                    if oa.timestamp() < unseen_cutoff:
                        eligible = not (item.status == "active" and oa.timestamp() >= fresh_cutoff)
                if eligible:
                    del self._items[k]
                    deleted += 1
        return {
            "examined": len(batch),
            "eligible_unseen": sum(1 for _, kind in batch if kind == "unseen"),
            "eligible_resolved": sum(1 for _, kind in batch if kind == "resolved"),
            "deleted": deleted,
            "dry_run": 1 if dry_run else 0,
        }


class InMemorySourceStatusRepository:
    def __init__(self) -> None:
        self._items: dict[str, SourceStatus] = {}

    def get(self, source_key: str) -> Optional[SourceStatus]:
        v = self._items.get(source_key)
        return deepcopy(v) if v else None

    def upsert(self, status: SourceStatus) -> None:
        self._items[status.sourceKey] = deepcopy(status)

    def list(self) -> list[SourceStatus]:
        return [deepcopy(v) for v in self._items.values()]


class InMemoryCameraRepository:
    def __init__(self) -> None:
        self._items: dict[str, Camera] = {}  # key: source|sourceId

    def _key(self, source_name: str, source_id: str) -> str:
        return f"{source_name}|{source_id}"
    def upsert_cameras(self, source_key: str, cameras: list[Camera]) -> dict[str, int]:
        inserted = 0
        updated = 0
        for cam in cameras:
            k = self._key(cam.source.name, cam.sourceId)
            if k in self._items:
                self._items[k] = cam
                updated += 1
            else:
                self._items[k] = cam
                inserted += 1
        return {"inserted": inserted, "updated": updated, "total": len(cameras)}

    def list_cameras(
        self,
        *,
        road: Optional[str] = None,
        province: Optional[str] = None,
        q: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[Camera], int]:
        items = list(self._items.values())
        if road:
            r = road.lower()
            items = [i for i in items if i.road.lower() == r]
        if province:
            p = province.lower()
            items = [i for i in items if (i.province or "").lower() == p]
        items = _match_text(
            items,
            q,
            ["sourceId", "id", "name", "road", "roadDestination", "province", "kilometerPoint"],
        )
        items.sort(key=lambda i: (i.road, i.sourceId))
        total = len(items)
        return [deepcopy(i) for i in items[offset : offset + limit]], total

    def get_camera(self, camera_id: str) -> Optional[Camera]:
        for item in self._items.values():
            if item.id == camera_id:
                return deepcopy(item)
        return None

    def get_camera_by_source_id(self, source_name: str, source_id: str) -> Optional[Camera]:
        item = self._items.get(self._key(source_name, source_id))
        return deepcopy(item) if item else None

    def count(self) -> int:
        return len(self._items)


class InMemorySpeedControlRepository:
    def __init__(self) -> None:
        self._items: dict[str, SpeedControl] = {}  # key: source|sourceId

    def _key(self, source_name: str, source_id: str) -> str:
        return f"{source_name}|{source_id}"

    def upsert_speed_controls(self, source_key: str, controls: list[SpeedControl]) -> dict[str, int]:
        inserted = 0
        updated = 0
        for ctl in controls:
            k = self._key(ctl.source.name, ctl.sourceId)
            if k in self._items:
                self._items[k] = ctl
                updated += 1
            else:
                self._items[k] = ctl
                inserted += 1
        return {"inserted": inserted, "updated": updated, "total": len(controls)}

    def list_speed_controls(
        self,
        *,
        road: Optional[str] = None,
        province: Optional[str] = None,
        kind: Optional[str] = None,
        q: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[SpeedControl], int]:
        items = list(self._items.values())
        if road:
            r = road.lower()
            items = [i for i in items if i.road.lower() == r]
        if province:
            p = province.lower()
            items = [i for i in items if (i.province or "").lower() == p]
        if kind:
            items = [i for i in items if i.kind == kind]
        items = _match_text(items, q, ["name", "road", "province"])
        items.sort(key=lambda i: (i.road, i.kind, i.sourceId))
        total = len(items)
        return [deepcopy(i) for i in items[offset : offset + limit]], total

    def get_speed_control(self, control_id: str) -> Optional[SpeedControl]:
        for item in self._items.values():
            if item.id == control_id:
                return deepcopy(item)
        return None

    def count(self) -> int:
        return len(self._items)


class InMemoryIngestionRunRepository:
    def __init__(self) -> None:
        self._items: dict[str, IngestionRun] = {}  # key: run id

    def save_run(self, run: IngestionRun) -> None:
        self._items[run.id] = deepcopy(run)

    def get_run(self, run_id: str) -> Optional[IngestionRun]:
        run = self._items.get(run_id)
        return deepcopy(run) if run else None

    def list_runs(
        self,
        *,
        source: Optional[str] = None,
        status: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[IngestionRun], int]:
        items = list(self._items.values())
        if source:
            items = [r for r in items if r.sourceKey == source]
        if status:
            items = [r for r in items if r.status == status]
        # Newest first (stable: equal timestamps keep insertion order).
        items.sort(key=lambda r: r.startedAt, reverse=True)
        total = len(items)
        return [deepcopy(r) for r in items[offset : offset + limit]], total


class InMemoryTrafficPointRepository:
    def __init__(self) -> None:
        self._items: dict[str, TrafficPoint] = {}  # key: source|sourceId

    def _key(self, source_name: str, source_id: str) -> str:
        return f"{source_name}|{source_id}"

    def upsert_traffic_points(self, source_key: str, points: list[TrafficPoint]) -> dict[str, int]:
        inserted = 0
        updated = 0
        for point in points:
            k = self._key(point.source.name, point.sourceId)
            if k in self._items:
                updated += 1
            else:
                inserted += 1
            self._items[k] = point
        return {"inserted": inserted, "updated": updated, "total": len(points)}

    def list_traffic_points(
        self,
        *,
        q: Optional[str] = None,
        reliability: Optional[str] = None,
        level_min: Optional[int] = None,
        level_max: Optional[int] = None,
        has_error: Optional[bool] = None,
        bbox: Optional[tuple[float, float, float, float]] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[TrafficPoint], int]:
        items = list(self._items.values())
        if q:
            needle = q.lower()
            items = [i for i in items if needle in (i.name or "").lower() or needle in (i.roadLabel or "").lower() or needle in str(i.sourceId or "").lower()]
        if reliability:
            items = [i for i in items if i.reliability == reliability]
        if has_error is not None:
            items = [i for i in items if i.error is has_error]
        if level_min is not None:
            items = [i for i in items if i.serviceLevel is not None and i.serviceLevel >= level_min]
        if level_max is not None:
            items = [i for i in items if i.serviceLevel is not None and i.serviceLevel <= level_max]
        if bbox is not None:
            min_lon, min_lat, max_lon, max_lat = bbox
            filtered = []
            for i in items:
                geom = i.geometry
                if not geom or geom.type != "Point" or not isinstance(geom.coordinates, list) or len(geom.coordinates) != 2:
                    continue
                lon, lat = geom.coordinates
                if isinstance(lon, (int, float)) and isinstance(lat, (int, float)) and min_lon <= float(lon) <= max_lon and min_lat <= float(lat) <= max_lat:
                    filtered.append(i)
            items = filtered
        items.sort(key=lambda i: i.id)
        items.sort(key=lambda i: (_as_aware_or_min(i.observedAt), _as_aware_or_min(i.feedTimestamp)), reverse=True)
        total = len(items)
        return [deepcopy(i) for i in items[offset: offset + limit]], total

    def get_traffic_point(self, point_id: str) -> Optional[TrafficPoint]:
        for item in self._items.values():
            if item.id == point_id:
                return deepcopy(item)
        return None

    def count(self) -> int:
        return len(self._items)


class InMemoryCameraImageCheckRepository:
    def __init__(self) -> None:
        self._items: dict[str, CameraImageCheck] = {}

    def upsert(self, check: CameraImageCheck) -> None:
        self._items[check.cameraId] = deepcopy(check)

    def apply_probe_observation(
        self,
        check: CameraImageCheck,
        *,
        fingerprint_enabled: bool = False,
        fingerprint_computed: bool = False,
        content_sha256: str | None = None,
        content_bytes: int | None = None,
        content_checked_at: datetime | None = None,
        content_error_code: str | None = None,
    ) -> None:
        existing = self._items.get(check.cameraId)
        merged = deepcopy(check)
        if not fingerprint_enabled:
            # preserve existing D3a fields if any? D2-only mode shouldn't erase them either.
            if existing is not None:
                merged.contentSha256 = existing.contentSha256
                merged.contentBytes = existing.contentBytes
                merged.contentCheckedAt = existing.contentCheckedAt
                merged.consecutiveSameContentCount = existing.consecutiveSameContentCount
                merged.lastDifferentContentAt = existing.lastDifferentContentAt
                merged.contentErrorCode = existing.contentErrorCode
            self._items[check.cameraId] = merged
            return

        if fingerprint_computed:
            prev_sha = existing.contentSha256 if existing else None
            prev_count = existing.consecutiveSameContentCount if existing and existing.consecutiveSameContentCount is not None else 0
            prev_last_diff = existing.lastDifferentContentAt if existing else None
            merged.contentSha256 = content_sha256
            merged.contentBytes = content_bytes
            merged.contentCheckedAt = content_checked_at
            merged.contentErrorCode = None
            if prev_sha == content_sha256:
                merged.consecutiveSameContentCount = prev_count + 1
                merged.lastDifferentContentAt = prev_last_diff
            else:
                merged.consecutiveSameContentCount = 1
                merged.lastDifferentContentAt = content_checked_at if prev_sha is not None else None
            self._items[check.cameraId] = merged
            return

        # D3a enabled but fingerprint not computed: preserve previous D3a fields.
        if existing is not None:
            merged.contentSha256 = existing.contentSha256
            merged.contentBytes = existing.contentBytes
            merged.contentCheckedAt = existing.contentCheckedAt
            merged.consecutiveSameContentCount = existing.consecutiveSameContentCount
            merged.lastDifferentContentAt = existing.lastDifferentContentAt
        merged.contentErrorCode = content_error_code
        merged.contentCheckedAt = content_checked_at
        self._items[check.cameraId] = merged

    def get_by_camera_id(self, camera_id: str) -> Optional[CameraImageCheck]:
        item = self._items.get(camera_id)
        return deepcopy(item) if item else None

    def list_by_camera_ids(self, camera_ids: list[str]) -> dict[str, CameraImageCheck]:
        return {cid: deepcopy(self._items[cid]) for cid in camera_ids if cid in self._items}
