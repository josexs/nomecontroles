from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

from pymongo import ASCENDING, DESCENDING, MongoClient, GEOSPHERE
from pymongo.collection import Collection

from nomecontroles_api.domain.models import Camera, Incident, IngestionRun, SourceStatus, SpeedControl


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
    for key in ["reportedAt", "updatedAt", "startAt", "endAt", "observedAt"]:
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
            doc = _incident_doc(inc)
            res = self.col.update_one(
                {"source.name": inc.source.name, "sourceId": inc.sourceId},
                {"$set": doc},
                upsert=True,
            )
            if res.upserted_id is not None:
                inserted += 1
            elif res.matched_count:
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
        total = self.col.count_documents(query)
        cursor = (
            self.col.find(query)
            .sort([("updatedAt", DESCENDING), ("reportedAt", DESCENDING)])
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
