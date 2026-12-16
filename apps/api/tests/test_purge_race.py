from __future__ import annotations

from datetime import datetime, timedelta, timezone

import mongomock

from nomecontroles_api.domain.models import Incident, SourceRef
from nomecontroles_api.repositories.mongo import MongoIncidentRepository
from nomecontroles_api.repositories.memory import InMemoryIncidentRepository

NOW = datetime(2026, 12, 14, 12, 0, tzinfo=timezone.utc)
SOURCE = SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official")


def _incident(i: int, **overrides):
    base = dict(
        id=f"dgt:{i}",
        sourceId=f"sit:s:rec:{i}",
        road="A-6",
        title=f"Incidencia {i}",
        source=SOURCE,
        status="active",
        observedAt=NOW - timedelta(hours=49),
        raw={"sourceKey": "dgt_incidents_v37"},
    )
    base.update(overrides)
    return Incident(**base)


def test_mongo_purge_rechecks_eligibility_at_delete_time():
    db = mongomock.MongoClient()["testdb"]
    repo = MongoIncidentRepository(db)
    repo.ensure_indexes()
    repo.upsert_incidents("dgt_incidents_v37", [_incident(1)])

    original_delete_many = repo.col.delete_many
    def racing_delete_many(filter, *args, **kwargs):
        # Simulate incident reappearing as current between selection and delete.
        repo.col.update_one(
            {"id": "dgt:1"},
            {"$set": {"observedAt": NOW - timedelta(minutes=1), "status": "active", "resolvedAt": None}},
        )
        return original_delete_many(filter, *args, **kwargs)

    repo.col.delete_many = racing_delete_many  # type: ignore[assignment]
    res = repo.purge_incidents(
        now=NOW,
        fresh_after_seconds=1200,
        unseen_retention_hours=48,
        resolved_retention_hours=48,
        batch_size=500,
        dry_run=False,
    )
    # It was selected (examined) but must NOT be deleted after reappearing.
    assert res["examined"] == 1
    assert res["deleted"] == 0
    assert repo.get_incident("dgt:1") is not None


def test_memory_purge_rechecks_eligibility_at_delete_time():
    repo = InMemoryIncidentRepository()
    repo.upsert_incidents("dgt_incidents_v37", [_incident(1)])

    # Monkeypatch: when purge computes candidates it sees old value; before delete we mutate.
    original = repo.purge_incidents
    def wrapped(**kwargs):
        # Run real logic but inject race by mutating item after selection is built.
        # Easier: directly simulate by making item fresh then calling real purge? No.
        return original(**kwargs)

    # Simpler deterministic race: subclass-like override not needed; mutate during delete by patching dict.
    class RacingDict(dict):
        def __getitem__(self, k):
            item = super().__getitem__(k)
            # mutate the stored object to look freshly observed when purge reads it for deletion
            if getattr(item, "id", None) == "dgt:1":
                item.observedAt = NOW - timedelta(minutes=1)
                item.status = "active"
                item.resolvedAt = None
            return item
        def get(self, k, default=None):
            if k in self:
                return self.__getitem__(k)
            return default

    repo._items = RacingDict(repo._items)
    res = repo.purge_incidents(
        now=NOW,
        fresh_after_seconds=1200,
        unseen_retention_hours=48,
        resolved_retention_hours=48,
        batch_size=500,
        dry_run=False,
    )
    assert res["examined"] == 1
    assert res["deleted"] == 0
    stored = repo.get_incident("dgt:1")
    assert stored is not None
