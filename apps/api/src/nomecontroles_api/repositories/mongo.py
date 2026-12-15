from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from pymongo import ASCENDING, DESCENDING, MongoClient, GEOSPHERE
from pymongo.collection import Collection
from pymongo.errors import DuplicateKeyError

from nomecontroles_api.domain.models import (
    INCIDENT_CURRENT_THRESHOLD_SECONDS,
    INCIDENT_HISTORIC_AFTER_DAYS,
    Camera,
    Incident,
    IngestionRun,
    SourceStatus,
    SpeedControl,
)
from nomecontroles_api.repositories.merge import merge_incident_docs


def _updatable_doc(doc: dict[str, Any]) -> dict[str, Any]:
    """Update payload: everything except identity keys (covered by the filter)."""
    return {k: v for k, v in doc.items() if k not in ("_id", "id", "sourceId")}


def _dt(value: Any) -> Optional[datetime]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return None


def _incident_doc(incident: Incident) -> dict[str, Any]:
    doc = incident.model_dump(mode="python")
    # Mongo doesn't like pydantic model objects for geometry; already dict
    return doc


def _incident_from_doc(doc: dict[str, Any]) -> Incident:
    doc = dict(doc)
    doc.pop("_id", None)
    # normalize datetimes
    for key in ["reportedAt", "updatedAt", "startAt", "endAt", "observedAt", "firstSeenAt", "resolvedAt"]:
        doc[key] = _dt(doc.get(key))
    return Incident.model_validate(doc)


class MongoIncidentRepository:
    def __init__(self, db):
        self.col: Collection = db["incidents"]

    def ensure_indexes(self) -> None:
        self.col.create_index([("source.name", ASCENDING), ("sourceId", ASCENDING)], unique=True)
        self.col.create_index([("status", ASCENDING), ("updatedAt", DESCENDING)])
        self.col.create_index([("road", ASCENDING), ("status", ASCENDING), ("updatedAt", DESCENDING)])
        self.col.create_index([("province", ASCENDING), ("updatedAt", DESCENDING)])
        # Sparse geo index (only docs with geometry)
        self.col.create_index([("geometry", GEOSPHERE)], sparse=True)

    def upsert_incidents(self, source_key: str, incidents: list[Incident]) -> dict[str, int]:
        inserted = 0
        updated = 0
        for inc in incidents:
            # Conservative merge (T2): the stored record is read so valid
            # fields survive incomplete re-observations. Same-source runs
            # are serialized by the ingestion service lock; a concurrent
            # insert racing this read falls back to an update below.
            existing = self.col.find_one({"source.name": inc.source.name, "sourceId": inc.sourceId})
            merged, is_insert = merge_incident_docs(
                ({k: v for k, v in existing.items() if k != "_id"} if existing else None),
                _incident_doc(inc),
            )
            if existing is None:
                try:
                    self.col.insert_one(merged)
                    inserted += 1
                except DuplicateKeyError:
                    # A concurrent writer inserted the same record after our
                    # read: merge over the fresh document and update it.
                    # Never a second insert, never a full overwrite.
                    fresh = self.col.find_one({"source.name": inc.source.name, "sourceId": inc.sourceId})
                    merged, _ = merge_incident_docs(
                        ({k: v for k, v in fresh.items() if k != "_id"} if fresh else None),
                        _incident_doc(inc),
                    )
                    self.col.update_one(
                        {"source.name": inc.source.name, "sourceId": inc.sourceId},
                        {"$set": _updatable_doc(merged)},
                    )
                    updated += 1
            else:
                self.col.update_one(
                    {"source.name": inc.source.name, "sourceId": inc.sourceId},
                    {"$set": _updatable_doc(merged)},
                )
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
        observed_after: Optional[datetime] = None,
        observed_before: Optional[datetime] = None,
        resolved: Optional[bool] = None,
        sort: str = "observed",
    ) -> tuple[list[Incident], int]:
        query: dict[str, Any] = {}
        if road:
            query["road"] = {"$regex": f"^{_escape_regex(road)}$", "$options": "i"}
        if province:
            query["province"] = {"$regex": f"^{_escape_regex(province)}$", "$options": "i"}
        if category:
            query["category"] = category
        if severity:
            query["severity"] = severity
        if status:
            query["status"] = status
        _apply_text_query(query, q, ["road", "title", "description", "location", "province", "municipality"])
        if observed_after is not None or observed_before is not None:
            observed_range: dict[str, Any] = {}
            if observed_after is not None:
                observed_range["$gte"] = observed_after
            if observed_before is not None:
                observed_range["$lte"] = observed_before
            query["observedAt"] = observed_range
        if resolved is True:
            query["resolvedAt"] = {"$exists": True, "$ne": None}
        elif resolved is False:
            query["resolvedAt"] = None
        if lifecycle is not None:
            # Query translation of compute_lifecycle (same constants, same
            # inclusive/exclusive boundaries). Memory applies the domain
            # function itself; test_incident_lifecycle_api asserts both
            # backends agree, including exact-boundary records.
            now = _dt(lifecycle_now) or datetime.now(timezone.utc)
            if lifecycle not in ("current", "unseen", "resolved", "historic"):
                return [], 0
            if lifecycle in ("resolved", "historic") and resolved is False:
                return [], 0
            if lifecycle in ("current", "unseen") and resolved is True:
                return [], 0
            fresh_cutoff = now - timedelta(seconds=INCIDENT_CURRENT_THRESHOLD_SECONDS)
            historic_cutoff = now - timedelta(days=INCIDENT_HISTORIC_AFTER_DAYS)
            if lifecycle == "current":
                if status is not None and status != "active":
                    return [], 0
                query["status"] = "active"
                query["resolvedAt"] = None
                lower = fresh_cutoff
                if observed_after is not None and _dt(observed_after) is not None:
                    lower = max(lower, _dt(observed_after))  # type: ignore[arg-type]
                observed_range = {"$gte": lower}
                if observed_before is not None:
                    observed_range["$lte"] = observed_before
                query["observedAt"] = observed_range
            elif lifecycle == "unseen":
                query["resolvedAt"] = None
                # status is pinned by the base query when given; the $ne
                # branch below stays correct either way (uniform conjunction).
                query["$or"] = [
                    {"status": {"$ne": "active"}},
                    {"observedAt": None},
                    {"observedAt": {"$lt": fresh_cutoff}},
                ]
            elif lifecycle == "resolved":
                # Inclusive lower bound: exactly 90 days is still resolved.
                query["resolvedAt"] = {"$gte": historic_cutoff}
            else:  # historic: strictly more than 90 days.
                query["resolvedAt"] = {"$lt": historic_cutoff}
        total = self.col.count_documents(query)
        # Stable total order: the public id is unique per incident and breaks
        # timestamp ties identically on every request and backend, so
        # limit/offset pages never duplicate or skip records. No new index:
        # the tiebreaker only orders within equal timestamps.
        if sort == "updated":
            sort_spec: list[tuple[str, int]] = [("updatedAt", DESCENDING), ("reportedAt", DESCENDING), ("id", ASCENDING)]
        else:
            # Default: most recently observed first.
            sort_spec = [("observedAt", DESCENDING), ("reportedAt", DESCENDING), ("id", ASCENDING)]
        cursor = (
            self.col.find(query)
            .sort(sort_spec)
            .skip(offset)
            .limit(limit)
        )
        return [_incident_from_doc(doc) for doc in cursor], total

    def get_incident(self, incident_id: str) -> Optional[Incident]:
        doc = self.col.find_one({"id": incident_id})
        return _incident_from_doc(doc) if doc else None

    def count(self) -> int:
        return self.col.count_documents({})

    def mark_missing_as_cleared(self, source_key: str, seen_source_ids: set[str], observed_at: datetime) -> int:
        res = self.col.update_many(
            {
                "raw.sourceKey": source_key,
                "status": "active",
                "sourceId": {"$nin": list(seen_source_ids)},
            },
            {
                "$set": {
                    "status": "cleared",
                    "freshness": "stale",
                    "updatedAt": observed_at,
                    "raw.clearedBy": "missing_from_feed",
                }
            },
        )
        return res.modified_count


def _camera_doc(camera: Camera) -> dict[str, Any]:
    return camera.model_dump(mode="python")


def _camera_from_doc(doc: dict[str, Any]) -> Camera:
    doc = dict(doc)
    doc.pop("_id", None)
    for key in ["observedAt", "lastUpdateAt"]:
        doc[key] = _dt(doc.get(key))
    return Camera.model_validate(doc)


class MongoCameraRepository:
    def __init__(self, db):
        self.col: Collection = db["cameras"]

    def ensure_indexes(self) -> None:
        self.col.create_index([("source.name", ASCENDING), ("sourceId", ASCENDING)], unique=True)
        self.col.create_index([("road", ASCENDING), ("sourceId", ASCENDING)])
        self.col.create_index([("province", ASCENDING)])
        # Sparse geo index (only docs with geometry)
        self.col.create_index([("geometry", GEOSPHERE)], sparse=True)

    def upsert_cameras(self, source_key: str, cameras: list[Camera]) -> dict[str, int]:
        inserted = 0
        updated = 0
        for cam in cameras:
            doc = _camera_doc(cam)
            res = self.col.update_one(
                {"source.name": cam.source.name, "sourceId": cam.sourceId},
                {"$set": doc},
                upsert=True,
            )
            if res.upserted_id is not None:
                inserted += 1
            elif res.matched_count:
                updated += 1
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
        query: dict[str, Any] = {}
        if road:
            query["road"] = {"$regex": f"^{_escape_regex(road)}$", "$options": "i"}
        if province:
            query["province"] = {"$regex": f"^{_escape_regex(province)}$", "$options": "i"}
        _apply_text_query(query, q, ["name", "road", "roadDestination", "province"])
        total = self.col.count_documents(query)
        cursor = (
            self.col.find(query)
            .sort([("road", ASCENDING), ("sourceId", ASCENDING)])
            .skip(offset)
            .limit(limit)
        )
        return [_camera_from_doc(doc) for doc in cursor], total

    def get_camera(self, camera_id: str) -> Optional[Camera]:
        doc = self.col.find_one({"id": camera_id})
        return _camera_from_doc(doc) if doc else None

    def count(self) -> int:
        return self.col.count_documents({})


def _speed_control_doc(control: SpeedControl) -> dict[str, Any]:
    return control.model_dump(mode="python")


def _speed_control_from_doc(doc: dict[str, Any]) -> SpeedControl:
    doc = dict(doc)
    doc.pop("_id", None)
    for key in ["observedAt", "feedPublicationTime"]:
        doc[key] = _dt(doc.get(key))
    return SpeedControl.model_validate(doc)


class MongoSpeedControlRepository:
    def __init__(self, db):
        self.col: Collection = db["speed_controls"]

    def ensure_indexes(self) -> None:
        self.col.create_index([("source.name", ASCENDING), ("sourceId", ASCENDING)], unique=True)
        self.col.create_index([("road", ASCENDING), ("kind", ASCENDING), ("sourceId", ASCENDING)])
        self.col.create_index([("province", ASCENDING)])
        self.col.create_index([("kind", ASCENDING)])
        # Sparse geo index (only docs with geometry)
        self.col.create_index([("geometry", GEOSPHERE)], sparse=True)

    def upsert_speed_controls(self, source_key: str, controls: list[SpeedControl]) -> dict[str, int]:
        inserted = 0
        updated = 0
        for ctl in controls:
            doc = _speed_control_doc(ctl)
            res = self.col.update_one(
                {"source.name": ctl.source.name, "sourceId": ctl.sourceId},
                {"$set": doc},
                upsert=True,
            )
            if res.upserted_id is not None:
                inserted += 1
            elif res.matched_count:
                updated += 1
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
        query: dict[str, Any] = {}
        if road:
            query["road"] = {"$regex": f"^{_escape_regex(road)}$", "$options": "i"}
        if province:
            query["province"] = {"$regex": f"^{_escape_regex(province)}$", "$options": "i"}
        if kind:
            query["kind"] = kind
        _apply_text_query(query, q, ["name", "road", "province"])
        total = self.col.count_documents(query)
        cursor = (
            self.col.find(query)
            .sort([("road", ASCENDING), ("kind", ASCENDING), ("sourceId", ASCENDING)])
            .skip(offset)
            .limit(limit)
        )
        return [_speed_control_from_doc(doc) for doc in cursor], total

    def get_speed_control(self, control_id: str) -> Optional[SpeedControl]:
        doc = self.col.find_one({"id": control_id})
        return _speed_control_from_doc(doc) if doc else None

    def count(self) -> int:
        return self.col.count_documents({})


class MongoSourceStatusRepository:
    def __init__(self, db):
        self.col: Collection = db["source_status"]

    def ensure_indexes(self) -> None:
        self.col.create_index([("sourceKey", ASCENDING)], unique=True)

    def get(self, source_key: str) -> Optional[SourceStatus]:
        doc = self.col.find_one({"sourceKey": source_key})
        if not doc:
            return None
        doc = dict(doc)
        doc.pop("_id", None)
        for k in ["lastAttemptAt", "lastSuccessAt", "lastErrorAt"]:
            doc[k] = _dt(doc.get(k))
        return SourceStatus.model_validate(doc)

    def upsert(self, status: SourceStatus) -> None:
        doc = status.model_dump(mode="python")
        self.col.update_one({"sourceKey": status.sourceKey}, {"$set": doc}, upsert=True)

    def list(self) -> list[SourceStatus]:
        items = []
        for doc in self.col.find({}).sort("sourceKey", ASCENDING):
            doc = dict(doc)
            doc.pop("_id", None)
            for k in ["lastAttemptAt", "lastSuccessAt", "lastErrorAt"]:
                doc[k] = _dt(doc.get(k))
            items.append(SourceStatus.model_validate(doc))
        return items


def _run_from_doc(doc: dict[str, Any]) -> IngestionRun:
    doc = dict(doc)
    doc.pop("_id", None)
    for key in ["startedAt", "finishedAt"]:
        doc[key] = _dt(doc.get(key))
    return IngestionRun.model_validate(doc)


class MongoIngestionRunRepository:
    def __init__(self, db):
        self.col: Collection = db["ingestion_runs"]

    def ensure_indexes(self) -> None:
        self.col.create_index([("id", ASCENDING)], unique=True)
        self.col.create_index([("sourceKey", ASCENDING), ("startedAt", DESCENDING)])
        self.col.create_index([("status", ASCENDING), ("startedAt", DESCENDING)])

    def save_run(self, run: IngestionRun) -> None:
        doc = run.model_dump(mode="python")
        self.col.update_one({"id": run.id}, {"$set": doc}, upsert=True)

    def get_run(self, run_id: str) -> Optional[IngestionRun]:
        doc = self.col.find_one({"id": run_id})
        return _run_from_doc(doc) if doc else None

    def list_runs(
        self,
        *,
        source: Optional[str] = None,
        status: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[IngestionRun], int]:
        query: dict[str, Any] = {}
        if source:
            query["sourceKey"] = source
        if status:
            query["status"] = status
        total = self.col.count_documents(query)
        cursor = (
            self.col.find(query)
            .sort([("startedAt", DESCENDING), ("_id", DESCENDING)])
            .skip(offset)
            .limit(limit)
        )
        return [_run_from_doc(doc) for doc in cursor], total


def _escape_regex(value: str) -> str:
    import re
    return re.escape(value)


def _apply_text_query(query: dict[str, Any], q: Optional[str], fields: list[str]) -> None:
    """Add a case-insensitive substring match over the given fields.

    Blank queries leave the query untouched (no filter). The needle is
    regex-escaped so characters like ``-`` or ``/`` in road names ("A-6",
    "AP-7") match literally and can never alter the query shape.
    """
    if not q or not q.strip():
        return
    needle = _escape_regex(q.strip())
    query["$or"] = [{field: {"$regex": needle, "$options": "i"}} for field in fields]


def create_mongo_client(uri: str) -> MongoClient:
    # Short server selection timeout so misconfig fails fast.
    return MongoClient(uri, serverSelectionTimeoutMS=5000, connectTimeoutMS=5000)
