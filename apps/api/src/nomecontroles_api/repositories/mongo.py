from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from pymongo import ASCENDING, DESCENDING, MongoClient, GEOSPHERE
from pymongo.collection import Collection, ReturnDocument
from pymongo.errors import DuplicateKeyError

from nomecontroles_api.domain.models import (
    INCIDENT_CURRENT_THRESHOLD_SECONDS,
    Camera,
    CameraImageCheck,
    Incident,
    IngestionRun,
    SourceStatus,
    SpeedControl,
    TrafficPoint,
)
from nomecontroles_api.repositories.merge import merge_incident_docs


def _updatable_doc(doc: dict[str, Any]) -> dict[str, Any]:
    """Update payload: everything except identity keys (covered by the filter)."""
    return {k: v for k, v in doc.items() if k not in ("_id", "id", "sourceId")}


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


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
        # Lifecycle/purge support: freshness window and retention lookups.
        self.col.create_index([("observedAt", DESCENDING)])
        self.col.create_index([("resolvedAt", ASCENDING)])
        self.col.create_index([("status", ASCENDING), ("observedAt", DESCENDING)])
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
        fresh_after_seconds: int | None = None,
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
            # Query translation of compute_lifecycle (same boundaries).
            # Memory applies the domain function itself; parity tests assert
            # both backends agree, including exact-boundary records.
            now = _dt(lifecycle_now) or datetime.now(timezone.utc)
            if lifecycle not in ("current", "unseen", "resolved"):
                return [], 0
            if lifecycle == "resolved" and resolved is False:
                return [], 0
            if lifecycle in ("current", "unseen") and resolved is True:
                return [], 0
            threshold = INCIDENT_CURRENT_THRESHOLD_SECONDS if fresh_after_seconds is None else int(fresh_after_seconds)
            fresh_cutoff = now - timedelta(seconds=threshold)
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
                unseen_or = [
                    {"status": {"$ne": "active"}},
                    {"observedAt": None},
                    {"observedAt": {"$lt": fresh_cutoff}},
                ]
                if "$or" in query:
                    existing_or = query.pop("$or")
                    query.setdefault("$and", []).extend([{"$or": existing_or}, {"$or": unseen_or}])
                else:
                    query["$or"] = unseen_or
            else:  # resolved: explicit confirmation only
                query["resolvedAt"] = {"$exists": True, "$ne": None}
        total = self.col.count_documents(query)
        # Stable total order: the public id is unique per incident and breaks
        # timestamp ties identically on every request and backend, so
        # limit/offset pages never duplicate or skip records.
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
        """Delete old unseen/resolved incidents safely (idempotent, batched).

        Never deletes current incidents. Never deletes legacy records whose age
        cannot be determined safely (missing observedAt/resolvedAt). Uses only
        observedAt (for unseen) and resolvedAt (for resolved) — never updatedAt.
        """
        now = _dt(now) or datetime.now(timezone.utc)
        fresh_cutoff = now - timedelta(seconds=int(fresh_after_seconds))
        unseen_cutoff = now - timedelta(hours=int(unseen_retention_hours))
        resolved_cutoff = now - timedelta(hours=int(resolved_retention_hours))

        unseen_query = {
            "resolvedAt": None,
            "observedAt": {"$type": "date", "$lt": unseen_cutoff},
            "$nor": [
                {"status": "active", "observedAt": {"$gte": fresh_cutoff}},
            ],
        }
        resolved_query = {
            "resolvedAt": {"$type": "date", "$lt": resolved_cutoff},
        }
        # Only ids are needed; batch limit prevents mass operations.
        stale_filter = {"$or": [unseen_query, resolved_query]}
        cursor = self.col.find(stale_filter, {"_id": 1, "observedAt": 1, "resolvedAt": 1}).limit(max(1, int(batch_size)))
        ids = [doc["_id"] for doc in cursor]
        examined = len(ids)
        # Classify for reporting (best-effort, same criteria).
        # We re-count using the selected ids to avoid deleting outside the batch.
        resolved_ids_filter = {"_id": {"$in": ids}, "resolvedAt": {"$type": "date", "$lt": resolved_cutoff}}
        unresolved_ids_filter = {"_id": {"$in": ids}, "resolvedAt": None}
        resolved_candidates = self.col.count_documents(resolved_ids_filter)
        unseen_candidates = self.col.count_documents(unresolved_ids_filter)
        deleted = 0
        if not dry_run and ids:
            # Re-apply eligibility filter at delete time to avoid a race where a
            # document changed (e.g. re-observed/current again) after selection.
            res = self.col.delete_many({"_id": {"$in": ids}, "$or": [unseen_query, resolved_query]})
            deleted = int(res.deleted_count or 0)
        return {
            "examined": examined,
            "eligible_unseen": unseen_candidates,
            "eligible_resolved": resolved_candidates,
            "deleted": deleted,
            "dry_run": 1 if dry_run else 0,
        }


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
        _apply_camera_text_query(query, q)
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

    def get_camera_by_source_id(self, source_name: str, source_id: str) -> Optional[Camera]:
        doc = self.col.find_one({"source.name": source_name, "sourceId": source_id})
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


def _road_query_regex(q: str) -> str | None:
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
    # Forbid trailing alnum that would change the number/token.
    return rf"(^|[^A-Z0-9]){re.escape(prefix)}{sep}{re.escape(num)}{re.escape(suffix)}(?![0-9A-Z])"


def _apply_text_query(query: dict[str, Any], q: Optional[str], fields: list[str]) -> None:
    """Add a case-insensitive match over the given fields.

    Blank queries leave the query untouched (no filter). The needle is
    regex-escaped so characters like ``-`` or ``/`` in road names ("A-6",
    "AP-7") match literally and can never alter the query shape.

    For road-identifier queries (e.g. A-6), the road field uses a
    boundary-safe token match so A-6 does not match A-66/A-67.
    """
    import re
    if not q or not q.strip():
        return
    needle = _escape_regex(q.strip())
    road_re = _road_query_regex(q)
    ors = []
    for field in fields:
        if road_re:
            # Road-identifier query: boundary-safe match prevents A-6 matching A-66.
            ors.append({field: {"$regex": road_re, "$options": "i"}})
        else:
            ors.append({field: {"$regex": needle, "$options": "i"}})
    query["$or"] = ors


def _apply_camera_text_query(query: dict[str, Any], q: Optional[str]) -> None:
    """Text search for cameras over identifiers and human-readable fields.

    Matches sourceId/id/name/road/roadDestination/province as case-insensitive
    substrings. kilometerPoint is numeric in storage, so it is matched via
    $toString+$regexMatch (Mongo 4.2+ / Atlas-compatible) to keep parity with
    the memory repository's stringified matching.
    """
    if not q or not q.strip():
        return
    needle = _escape_regex(q.strip())
    text_fields = ["sourceId", "id", "name", "road", "roadDestination", "province"]
    clauses: list[dict[str, Any]] = [{field: {"$regex": needle, "$options": "i"}} for field in text_fields]
    # kilometerPoint is stored as a number; $regex cannot match numbers directly.
    # $toString returns null for null/missing values; $ifNull normalizes that to ""
    # because $regexMatch requires a string input.
    km_input: dict[str, Any] = {"$ifNull": [{"$toString": "$kilometerPoint"}, ""]}
    clauses.append(
        {
            "$expr": {
                "$regexMatch": {
                    "input": km_input,
                    "regex": needle,
                    "options": "i",
                }
            }
        }
    )
    # Handle representation differences: JS/Mongo may stringify integer-valued
    # doubles as "24" while Python/inputs may use "24.0" (and vice versa).
    import re as _re

    raw = q.strip()
    alt_needle: str | None = None
    if _re.fullmatch(r"[0-9]+[.,]0+", raw):
        alt_needle = _escape_regex(raw.split(",")[0].split(".")[0])
    elif _re.fullmatch(r"[0-9]+", raw):
        # integer query: also match decimal form "24.0..." if stored that way
        alt_needle = _escape_regex(raw) + r"[.,]0+"
    if alt_needle and alt_needle != needle:
        clauses.append(
            {
                "$expr": {
                    "$regexMatch": {
                        "input": km_input,
                        "regex": alt_needle,
                        "options": "i",
                    }
                }
            }
        )
    query["$or"] = clauses


def create_mongo_client(uri: str) -> MongoClient:
    # Short server selection timeout so misconfig fails fast.
    return MongoClient(uri, serverSelectionTimeoutMS=5000, connectTimeoutMS=5000)


def _traffic_point_doc(point: TrafficPoint) -> dict[str, Any]:
    return point.model_dump(mode="python")


def _traffic_point_from_doc(doc: dict[str, Any]) -> TrafficPoint:
    doc = dict(doc)
    doc.pop("_id", None)
    for key in ["observedAt", "feedTimestamp"]:
        doc[key] = _dt(doc.get(key))
    return TrafficPoint.model_validate(doc)


class MongoTrafficPointRepository:
    def __init__(self, db):
        self.col: Collection = db["traffic_points"]

    def ensure_indexes(self) -> None:
        self.col.create_index([("source.name", ASCENDING), ("sourceId", ASCENDING)], unique=True)
        self.col.create_index([("observedAt", DESCENDING)])
        self.col.create_index([("serviceLevel", ASCENDING)])
        self.col.create_index([("reliability", ASCENDING)])
        self.col.create_index([("geometry", GEOSPHERE)], sparse=True)

    def upsert_traffic_points(self, source_key: str, points: list[TrafficPoint]) -> dict[str, int]:
        inserted = 0
        updated = 0
        for point in points:
            doc = _traffic_point_doc(point)
            existing = self.col.find_one({"source.name": point.source.name, "sourceId": point.sourceId})
            if existing is None:
                try:
                    self.col.insert_one(doc)
                    inserted += 1
                except DuplicateKeyError:
                    self.col.update_one(
                        {"source.name": point.source.name, "sourceId": point.sourceId},
                        {"$set": _updatable_doc(doc)},
                    )
                    updated += 1
            else:
                self.col.update_one(
                    {"source.name": point.source.name, "sourceId": point.sourceId},
                    {"$set": _updatable_doc(doc)},
                )
                updated += 1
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
        query: dict[str, Any] = {}
        _apply_text_query(query, q, ["name", "roadLabel", "sourceId"])
        if reliability:
            query["reliability"] = reliability
        if has_error is not None:
            query["error"] = has_error
        if level_min is not None or level_max is not None:
            rng: dict[str, Any] = {}
            if level_min is not None:
                rng["$gte"] = level_min
            if level_max is not None:
                rng["$lte"] = level_max
            query["serviceLevel"] = rng
        if bbox is not None:
            min_lon, min_lat, max_lon, max_lat = bbox
            # Use GeoJSON polygon for 2dsphere index compatibility.
            query["geometry"] = {
                "$geoWithin": {
                    "$geometry": {
                        "type": "Polygon",
                        "coordinates": [[
                            [min_lon, min_lat],
                            [max_lon, min_lat],
                            [max_lon, max_lat],
                            [min_lon, max_lat],
                            [min_lon, min_lat],
                        ]],
                    }
                }
            }
        total = self.col.count_documents(query)
        cursor = (
            self.col.find(query)
            .sort([("observedAt", DESCENDING), ("feedTimestamp", DESCENDING), ("id", ASCENDING)])
            .skip(offset)
            .limit(limit)
        )
        return [_traffic_point_from_doc(doc) for doc in cursor], total

    def get_traffic_point(self, point_id: str) -> Optional[TrafficPoint]:
        doc = self.col.find_one({"id": point_id})
        return _traffic_point_from_doc(doc) if doc else None

    def count(self) -> int:
        return self.col.count_documents({})


def _camera_image_check_doc(check: CameraImageCheck) -> dict[str, Any]:
    return check.model_dump(mode="python")


def _camera_image_check_from_doc(doc: dict[str, Any]) -> CameraImageCheck:
    doc = dict(doc)
    doc.pop("_id", None)
    doc["checkedAt"] = _dt(doc.get("checkedAt"))
    doc["contentCheckedAt"] = _dt(doc.get("contentCheckedAt"))
    doc["lastDifferentContentAt"] = _dt(doc.get("lastDifferentContentAt"))
    return CameraImageCheck.model_validate(doc)


class MongoCameraImageCheckRepository:
    def __init__(self, db):
        self.col: Collection = db["camera_image_checks"]

    def ensure_indexes(self) -> None:
        self.col.create_index([("cameraId", ASCENDING)], unique=True)
        self.col.create_index([("sourceId", ASCENDING)])
        self.col.create_index([("checkedAt", ASCENDING)])

    def upsert(self, check: CameraImageCheck) -> None:
        doc = _camera_image_check_doc(check)
        self.col.update_one({"cameraId": check.cameraId}, {"$set": doc}, upsert=True)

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
        """Persist D2 availability and (optionally) D3a fingerprint atomically.

        D2 fields are always updated. D3a fields are updated only when D3a is
        enabled: on success (fingerprint_computed) the counter/hash are updated
        atomically; on D3a failure the previous fingerprint fields are preserved
        and only contentErrorCode/contentCheckedAt are set.
        """
        d2 = {
            "cameraId": check.cameraId,
            "sourceId": check.sourceId,
            "imageUrl": check.imageUrl,
            "status": check.status,
            "checkedAt": check.checkedAt,
            "checkMethod": check.checkMethod,
            "httpStatus": check.httpStatus,
            "contentType": check.contentType,
            "contentLength": check.contentLength,
            "lastModified": check.lastModified,
            "latencyMs": check.latencyMs,
            "errorCode": check.errorCode,
        }
        if not fingerprint_enabled:
            self.col.update_one({"cameraId": check.cameraId}, {"$set": d2}, upsert=True)
            return

        if fingerprint_computed:
            pipeline = [
                {"$set": d2},
                {
                    "$set": {
                        "contentSha256": content_sha256,
                        "contentBytes": content_bytes,
                        "contentCheckedAt": content_checked_at,
                        "contentErrorCode": None,
                        "consecutiveSameContentCount": {
                            "$cond": [
                                {"$eq": ["$contentSha256", content_sha256]},
                                {"$add": [{"$ifNull": ["$consecutiveSameContentCount", 0]}, 1]},
                                1,
                            ]
                        },
                        "lastDifferentContentAt": {
                            "$cond": [
                                {
                                    "$and": [
                                        {"$ne": [{"$ifNull": ["$contentSha256", None]}, None]},
                                        {"$ne": ["$contentSha256", content_sha256]},
                                    ]
                                },
                                content_checked_at,
                                "$lastDifferentContentAt",
                            ]
                        },
                    }
                },
            ]
            self.col.update_one({"cameraId": check.cameraId}, pipeline, upsert=True)
            return

        # D3a enabled but fingerprint not computed (error/too large/unavailable): preserve prior D3a fields.
        d2["contentErrorCode"] = content_error_code
        d2["contentCheckedAt"] = content_checked_at
        self.col.update_one({"cameraId": check.cameraId}, {"$set": d2}, upsert=True)

    def get_by_camera_id(self, camera_id: str) -> Optional[CameraImageCheck]:
        doc = self.col.find_one({"cameraId": camera_id})
        return _camera_image_check_from_doc(doc) if doc else None

    def list_by_camera_ids(self, camera_ids: list[str]) -> dict[str, CameraImageCheck]:
        if not camera_ids:
            return {}
        out: dict[str, CameraImageCheck] = {}
        for doc in self.col.find({"cameraId": {"$in": camera_ids}}):
            item = _camera_image_check_from_doc(doc)
            out[item.cameraId] = item
        return out


class MongoProbeExecutionLock:
    """Distributed lease lock for singleton scheduler execution.

    Uses atomic find_one_and_update on `scheduler_locks`. No external infra.
    """

    def __init__(self, db, *, name: str = "camera_image_probe"):
        self.col: Collection = db["scheduler_locks"]
        self.name = name

    def ensure_indexes(self) -> None:
        self.col.create_index([("name", ASCENDING)], unique=True)

    def acquire(self, *, owner: str, ttl_seconds: int) -> bool:
        now = _utcnow()
        expires_at = now + timedelta(seconds=max(30, int(ttl_seconds)))
        doc = self.col.find_one_and_update(
            {
                "name": self.name,
                "$or": [
                    {"expiresAt": {"$lte": now}},
                    {"owner": owner},
                    {"expiresAt": {"$exists": False}},
                ],
            },
            {"$set": {"name": self.name, "owner": owner, "acquiredAt": now, "expiresAt": expires_at}},
            upsert=False,
            return_document=ReturnDocument.AFTER,
        )
        if doc is not None:
            return doc.get("owner") == owner
        # First insert attempt (no existing doc). Handle race safely.
        try:
            self.col.insert_one({"name": self.name, "owner": owner, "acquiredAt": now, "expiresAt": expires_at})
            return True
        except DuplicateKeyError:
            # Someone else created it; retry once.
            doc = self.col.find_one_and_update(
                {"name": self.name, "$or": [{"expiresAt": {"$lte": now}}, {"owner": owner}]},
                {"$set": {"name": self.name, "owner": owner, "acquiredAt": now, "expiresAt": expires_at}},
                upsert=False,
                return_document=ReturnDocument.AFTER,
            )
            return bool(doc and doc.get("owner") == owner)

    def release(self, *, owner: str) -> None:
        now = _utcnow()
        self.col.update_one({"name": self.name, "owner": owner}, {"$set": {"expiresAt": now, "releasedAt": now}})
