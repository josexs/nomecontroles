from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
from typing import Optional

from nomecontroles_api.domain.models import Camera, Incident, IngestionRun, SourceStatus, SpeedControl


def _match_text(items: list, q: Optional[str], fields: list[str]) -> list:
    """Case-insensitive substring match over the given model fields.

    Blank queries match everything (no filter). Field values may be None.
    """
    if not q or not q.strip():
        return items
    needle = q.strip().lower()
    out = []
    for item in items:
        for field in fields:
            value = getattr(item, field, None)
            if value and needle in str(value).lower():
                out.append(item)
                break
    return out


class InMemoryIncidentRepository:
    def __init__(self) -> None:
        self._items: dict[str, Incident] = {}  # key: source|sourceId

    def _key(self, source_name: str, source_id: str) -> str:
        return f"{source_name}|{source_id}"
    def upsert_incidents(self, source_key: str, incidents: list[Incident]) -> dict[str, int]:
        inserted = 0
        updated = 0
        for inc in incidents:
            k = self._key(inc.source.name, inc.sourceId)
            if k in self._items:
                self._items[k] = inc
                updated += 1
            else:
                self._items[k] = inc
                inserted += 1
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
        items.sort(key=lambda i: (i.updatedAt or i.reportedAt or datetime.min.replace(tzinfo=timezone.utc)), reverse=True)
        total = len(items)
        return [deepcopy(i) for i in items[offset : offset + limit]], total

    def get_incident(self, incident_id: str) -> Optional[Incident]:
        for item in self._items.values():
            if item.id == incident_id:
                return deepcopy(item)
        return None

    def count(self) -> int:
        return len(self._items)

    def mark_missing_as_cleared(self, source_key: str, seen_source_ids: set[str], observed_at: datetime) -> int:
        changed = 0
        for k, item in self._items.items():
            if item.raw.get("sourceKey") != source_key:
                continue
            if item.sourceId not in seen_source_ids and item.status == "active":
                item.status = "cleared"
                item.freshness = "stale"
                item.updatedAt = observed_at
                item.raw["clearedBy"] = "missing_from_feed"
                self._items[k] = item
                changed += 1
        return changed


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
        items = _match_text(items, q, ["name", "road", "roadDestination", "province"])
        items.sort(key=lambda i: (i.road, i.sourceId))
        total = len(items)
        return [deepcopy(i) for i in items[offset : offset + limit]], total

    def get_camera(self, camera_id: str) -> Optional[Camera]:
        for item in self._items.values():
            if item.id == camera_id:
                return deepcopy(item)
        return None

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
