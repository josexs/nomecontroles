from __future__ import annotations

from datetime import datetime, timedelta, timezone

import mongomock
import pytest
from pymongo.errors import DuplicateKeyError

from nomecontroles_api.domain.models import Incident, SourceRef
from nomecontroles_api.repositories.memory import InMemoryIncidentRepository
from nomecontroles_api.repositories.merge import (
    is_valid_geometry,
    merge_incident_docs,
    merge_raw,
)
from nomecontroles_api.repositories.mongo import MongoIncidentRepository

NOW = datetime(2026, 12, 14, 9, 30, tzinfo=timezone.utc)
SOURCE = SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official")


def _incident(**overrides):
    base = dict(
        id="dgt:sit1rec1",
        sourceId="sit:s:rec:1",
        road="A-6",
        title="Obras de mantenimiento",
        description="Causa: roadworks",
        location="A-6 km 10",
        province="Madrid",
        municipality="Madrid",
        autonomousCommunity="Madrid",
        direction="positive",
        laneInfo="right lane closed",
        severity="minor",
        status="active",
        category="works",
        reportedAt=NOW - timedelta(days=1),
        updatedAt=NOW - timedelta(hours=2),
        startAt=NOW - timedelta(days=1),
        endAt=None,
        geometry={"type": "Point", "coordinates": [-3.7, 40.4]},
        source=SOURCE,
        observedAt=NOW - timedelta(hours=2),
        freshness="live",
        raw={"sourceKey": "dgt_incidents_v37", "recordId": "1", "version": "3"},
    )
    base.update(overrides)
    return Incident(**base)


def _repos():
    """(name, repo) pairs: memory and mongomock-backed mongo with same contract."""
    mongo = MongoIncidentRepository(mongomock.MongoClient()["testdb"])
    mongo.ensure_indexes()
    return [("memory", InMemoryIncidentRepository()), ("mongo", mongo)]


def _stored(repo) -> Incident:
    item = repo.get_incident("dgt:sit1rec1")
    assert item is not None
    return item


@pytest.mark.parametrize("name,repo", _repos())
def test_insert_sets_first_seen_at(name, repo):
    repo.upsert_incidents("dgt_incidents_v37", [_incident()])
    stored = _stored(repo)
    assert stored.firstSeenAt == NOW - timedelta(hours=2), name
    assert stored.lastRunId is None, name  # T3 wires it; T2 never invents it


@pytest.mark.parametrize("name,repo", _repos())
def test_reingest_preserves_first_seen_at(name, repo):
    repo.upsert_incidents("dgt_incidents_v37", [_incident()])
    first = _stored(repo).firstSeenAt
    repo.upsert_incidents("dgt_incidents_v37", [_incident(observedAt=NOW)])
    stored = _stored(repo)
    assert stored.firstSeenAt == first, name
    assert stored.observedAt == NOW, name


@pytest.mark.parametrize("name,repo", _repos())
def test_old_record_without_first_seen_stays_without_backfill(name, repo):
    # Simulate a pre-T2 document: stored without firstSeenAt, re-observed.
    repo.upsert_incidents("dgt_incidents_v37", [_incident()])
    stored = _stored(repo)
    assert stored.firstSeenAt is not None
    if name == "memory":
        repo._items["DGT (NAP DATEX2 v3.7 incidents)|sit:s:rec:1"].firstSeenAt = None
    else:
        repo.col.update_one({"id": "dgt:sit1rec1"}, {"$unset": {"firstSeenAt": ""}})
    repo.upsert_incidents("dgt_incidents_v37", [_incident(observedAt=NOW)])
    assert _stored(repo).firstSeenAt is None, name


@pytest.mark.parametrize("name,repo", _repos())
def test_observed_at_updates_and_never_rewinds(name, repo):
    repo.upsert_incidents("dgt_incidents_v37", [_incident()])
    repo.upsert_incidents("dgt_incidents_v37", [_incident(observedAt=NOW)])
    assert _stored(repo).observedAt == NOW, name
    # An older (or missing) observation date cannot rewind the stored one.
    repo.upsert_incidents("dgt_incidents_v37", [_incident(observedAt=NOW - timedelta(days=5))])
    assert _stored(repo).observedAt == NOW, name
    repo.upsert_incidents("dgt_incidents_v37", [_incident(observedAt=None)])
    assert _stored(repo).observedAt == NOW, name


@pytest.mark.parametrize("name,repo", _repos())
def test_updated_at_never_rewinds(name, repo):
    repo.upsert_incidents("dgt_incidents_v37", [_incident()])
    base = NOW - timedelta(hours=2)
    repo.upsert_incidents("dgt_incidents_v37", [_incident(updatedAt=base - timedelta(hours=1))])
    assert _stored(repo).updatedAt == base, name
    repo.upsert_incidents("dgt_incidents_v37", [_incident(updatedAt=base)])
    assert _stored(repo).updatedAt == base, name  # equal: no-op
    repo.upsert_incidents("dgt_incidents_v37", [_incident(updatedAt=NOW)])
    assert _stored(repo).updatedAt == NOW, name


@pytest.mark.parametrize("name,repo", _repos())
def test_none_empty_unknown_never_clear_informative_fields(name, repo):
    repo.upsert_incidents("dgt_incidents_v37", [_incident()])
    repo.upsert_incidents(
        "dgt_incidents_v37",
        [
            _incident(
                province=None,
                municipality=None,
                description="",
                location="",
                title="",
                laneInfo="",
                direction="",
                road="UNKNOWN",
                severity="unknown",
                category="unknown",
                status="unknown",
                geometry=None,
                reportedAt=None,
                startAt=None,
            )
        ],
    )
    stored = _stored(repo)
    assert stored.province == "Madrid", name
    assert stored.municipality == "Madrid", name
    assert stored.description == "Causa: roadworks", name
    assert stored.location == "A-6 km 10", name
    assert stored.title == "Obras de mantenimiento", name
    assert stored.laneInfo == "right lane closed", name
    assert stored.direction == "positive", name
    assert stored.road == "A-6", name
    assert stored.severity == "minor", name
    assert stored.category == "works", name
    assert stored.status == "active", name  # unknown status degrades nothing
    assert stored.geometry is not None, name
    assert stored.reportedAt is not None, name
    assert stored.startAt is not None, name


@pytest.mark.parametrize("name,repo", _repos())
def test_known_values_replace_unknown_ones(name, repo):
    repo.upsert_incidents("dgt_incidents_v37", [_incident(severity="unknown", category="unknown", road="UNKNOWN")])
    repo.upsert_incidents("dgt_incidents_v37", [_incident(severity="critical", category="accident", road="A-42")])
    stored = _stored(repo)
    assert (stored.severity, stored.category, stored.road) == ("critical", "accident", "A-42"), name


@pytest.mark.parametrize("name,repo", _repos())
def test_known_values_update_between_known_values(name, repo):
    repo.upsert_incidents("dgt_incidents_v37", [_incident(severity="minor", category="works")])
    repo.upsert_incidents("dgt_incidents_v37", [_incident(severity="critical", category="accident")])
    stored = _stored(repo)
    assert (stored.severity, stored.category) == ("critical", "accident"), name


@pytest.mark.parametrize("name,repo", _repos())
def test_geometry_survives_missing_and_invalid_replacements(name, repo):
    repo.upsert_incidents("dgt_incidents_v37", [_incident()])
    good = _stored(repo).geometry
    assert good is not None
    for bad in (None, {"type": "Point", "coordinates": []}, {"type": "Point", "coordinates": ["x", None]}):
        repo.upsert_incidents("dgt_incidents_v37", [_incident(geometry=bad)])
        stored = _stored(repo)
        assert stored.geometry == good, (name, bad)
    # Structurally invalid shapes can only arrive as raw dicts (the model
    # itself only accepts Point/LineString): they must not replace either.
    old_doc = _stored(repo).model_dump(mode="python")
    for bad in ({"type": "Polygon", "coordinates": []}, {"type": "Point", "coordinates": []}, "not-a-geometry", [1, 2]):
        merged, is_insert = merge_incident_docs(old_doc, {**old_doc, "geometry": bad})
        assert is_insert is False
        assert merged["geometry"] == old_doc["geometry"], (name, bad)
    # A valid new geometry does replace.
    repo.upsert_incidents("dgt_incidents_v37", [_incident(geometry={"type": "Point", "coordinates": [-3.8, 40.5]})])
    assert _stored(repo).geometry is not None
    assert _stored(repo).geometry.coordinates == [-3.8, 40.5], name  # type: ignore[union-attr]


def test_is_valid_geometry_unit_cases():
    assert is_valid_geometry({"type": "Point", "coordinates": [-3.7, 40.4]}) is True
    assert is_valid_geometry({"type": "Point", "coordinates": [-3.7, 40.4, 650.0]}) is True
    assert is_valid_geometry({"type": "LineString", "coordinates": [[0.0, 0.0], [1.0, 1.0]]}) is True
    assert is_valid_geometry(None) is False
    assert is_valid_geometry({}) is False
    assert is_valid_geometry({"type": "Point", "coordinates": []}) is False
    assert is_valid_geometry({"type": "Point", "coordinates": [True, 40.4]}) is False
    assert is_valid_geometry({"type": "Point", "coordinates": ["-3.7", 40.4]}) is False
    assert is_valid_geometry({"type": "LineString", "coordinates": [[0.0, 0.0]]}) is False
    assert is_valid_geometry({"type": "Circle", "coordinates": [0.0, 0.0]}) is False
    assert is_valid_geometry("POINT(1 2)") is False


@pytest.mark.parametrize("name,repo", _repos())
def test_falsy_valid_values_survive(name, repo):
    repo.upsert_incidents(
        "dgt_incidents_v37", [_incident(raw={"sourceKey": "dgt_incidents_v37", "flag": True, "count": 5})]
    )
    repo.upsert_incidents(
        "dgt_incidents_v37", [_incident(raw={"sourceKey": "dgt_incidents_v37", "flag": False, "count": 0})]
    )
    raw = _stored(repo).raw
    assert raw["flag"] is False, name
    assert raw["count"] == 0, name


@pytest.mark.parametrize("name,repo", _repos())
def test_raw_merges_old_new_and_nested(name, repo):
    repo.upsert_incidents(
        "dgt_incidents_v37",
        [
            _incident(
                raw={
                    "sourceKey": "dgt_incidents_v37",
                    "recordId": "1",
                    "version": "3",
                    "oldKey": "keep-me",
                    "detailedCause": {"a": "1", "b": "2", "gone": "old"},
                    "tags": ["x"],
                }
            )
        ],
    )
    repo.upsert_incidents(
        "dgt_incidents_v37",
        [
            _incident(
                raw={
                    "sourceKey": "dgt_incidents_v37",
                    "recordId": "1",
                    "version": "4",
                    "newKey": "added",
                    "detailedCause": {"b": "changed", "c": None},
                    "tags": ["y"],
                    "empty": None,
                }
            )
        ],
    )
    raw = _stored(repo).raw
    assert raw["oldKey"] == "keep-me", name  # absent new keys are conserved
    assert raw["newKey"] == "added", name
    assert raw["version"] == "4", name
    # Nested dicts merge recursively; None-new keeps the old sub-value,
    # None for an absent sub-key is stored neutrally.
    assert raw["detailedCause"] == {"a": "1", "b": "changed", "gone": "old", "c": None}, name
    assert raw["tags"] == ["y"], name  # lists replace wholesale
    assert raw["empty"] is None, name


def test_merge_raw_unit_no_mutation_and_nesting():
    old = {"a": 1, "nested": {"x": 1, "y": 2}, "lst": [1]}
    new = {"nested": {"y": None, "z": 3}, "lst": [2], "flag": False, "zero": 0, "nil": None}
    merged = merge_raw(old, new)
    assert merged == {"a": 1, "nested": {"x": 1, "y": 2, "z": 3}, "lst": [2], "flag": False, "zero": 0, "nil": None}
    assert old == {"a": 1, "nested": {"x": 1, "y": 2}, "lst": [1]}  # inputs untouched
    assert new["nested"] == {"y": None, "z": 3}


@pytest.mark.parametrize("name,repo", _repos())
def test_identifiers_and_dedup_keys_stay_intact(name, repo):
    repo.upsert_incidents("dgt_incidents_v37", [_incident()])
    repo.upsert_incidents("dgt_incidents_v37", [_incident(title="changed", description="changed")])
    stored = _stored(repo)
    assert (stored.id, stored.sourceId, stored.source.name) == ("dgt:sit1rec1", "sit:s:rec:1", SOURCE.name), name
    assert stored.title == "changed", name
    assert repo.count() == 1, name


@pytest.mark.parametrize("name,repo", _repos())
def test_dedup_counts_and_idempotent_reupserts(name, repo):
    incident = _incident()
    assert repo.upsert_incidents("dgt_incidents_v37", [incident]) == {"inserted": 1, "updated": 0, "total": 1}
    assert repo.upsert_incidents("dgt_incidents_v37", [incident]) == {"inserted": 0, "updated": 1, "total": 1}
    first = _stored(repo)
    assert repo.upsert_incidents("dgt_incidents_v37", [_incident()]) == {"inserted": 0, "updated": 1, "total": 1}
    assert repo.count() == 1, name
    # An identical re-upsert converges to the same stored document.
    again = _stored(repo)
    assert again.model_dump(mode="json") == first.model_dump(mode="json"), name


@pytest.mark.parametrize("name,repo", _repos())
def test_explicit_cleared_status_passes_through_without_resolving(name, repo):
    repo.upsert_incidents("dgt_incidents_v37", [_incident()])
    repo.upsert_incidents("dgt_incidents_v37", [_incident(status="cleared")])
    stored = _stored(repo)
    assert stored.status == "cleared", name
    assert stored.resolvedAt is None, name  # no resolution invented in T2


def test_unclassified_future_keys_still_flow_through():
    merged, is_insert = merge_incident_docs(None, {"id": "x", "futureField": "hello", "observedAt": None})
    assert is_insert is True
    assert merged["futureField"] == "hello"
    old = {"id": "x", "futureField": "old", "observedAt": None}
    merged, is_insert = merge_incident_docs(old, {"id": "x", "futureField": "new"})
    assert is_insert is False
    assert merged["futureField"] == "new"


def test_mongo_duplicate_race_falls_back_to_update():
    from nomecontroles_api.repositories.mongo import _incident_doc

    repo = MongoIncidentRepository(mongomock.MongoClient()["testdb"])
    repo.ensure_indexes()
    # A concurrent writer commits the record first...
    repo.col.insert_one(_incident_doc(_incident(id="dgt:other", sourceId="sit:s:rec:9", title="concurrent")))
    # ...but our read raced ahead and saw nothing, so our insert collides.
    real_find = repo.col.find_one
    real_insert = repo.col.insert_one
    reads = []

    def _once_none(*args, **kwargs):
        if not reads:
            reads.append(1)
            return None
        return real_find(*args, **kwargs)

    def _boom(doc):
        raise DuplicateKeyError("simulated race")

    repo.col.find_one = _once_none  # type: ignore[method-assign]
    repo.col.insert_one = _boom  # type: ignore[method-assign]
    try:
        res = repo.upsert_incidents("dgt_incidents_v37", [_incident(id="dgt:other", sourceId="sit:s:rec:9", title="merged")])
    finally:
        repo.col.find_one = real_find  # type: ignore[method-assign]
        repo.col.insert_one = real_insert  # type: ignore[method-assign]
    assert res == {"inserted": 0, "updated": 1, "total": 1}
    assert repo.count() == 1
    stored = repo.get_incident("dgt:other")
    assert stored is not None and stored.title == "merged"


def test_mongo_and_memory_agree_on_merged_result():
    scenario = [
        _incident(),
        _incident(observedAt=NOW, province=None, severity="unknown", geometry=None, updatedAt=NOW),
        _incident(observedAt=NOW + timedelta(minutes=5), severity="critical", raw={"sourceKey": "k", "n": 1}),
    ]
    results = {}
    for name, repo in _repos():
        for inc in scenario:
            repo.upsert_incidents("dgt_incidents_v37", [inc])
        stored = repo.get_incident("dgt:sit1rec1")
        assert stored is not None
        results[name] = stored.model_dump(mode="json")
    assert results["memory"] == results["mongo"]


# HU-011 subtype merge tests added below


# --- HU-011: subtype merge policy -------------------------------------------

def test_subtype_known_updates_null():
    old = _incident(subtype=None).model_dump(mode="python")
    new = _incident(subtype="road_closure").model_dump(mode="python")
    merged, _ = merge_incident_docs(old, new)
    assert merged["subtype"] == "road_closure"


def test_subtype_null_does_not_overwrite_known():
    old = _incident(subtype="road_closure").model_dump(mode="python")
    new = _incident(subtype=None).model_dump(mode="python")
    merged, _ = merge_incident_docs(old, new)
    assert merged["subtype"] == "road_closure"


def test_subtype_unknown_value_does_not_overwrite_known():
    old = _incident(subtype="road_closure").model_dump(mode="python")
    new = _incident(subtype="road_closure").model_dump(mode="python")
    new["subtype"] = "not_a_real_subtype"
    merged, _ = merge_incident_docs(old, new)
    assert merged["subtype"] == "road_closure"


def test_subtype_known_can_change_to_known():
    old = _incident(subtype="lane_closure").model_dump(mode="python")
    new = _incident(subtype="road_closure").model_dump(mode="python")
    merged, _ = merge_incident_docs(old, new)
    assert merged["subtype"] == "road_closure"


def test_subtype_missing_in_old_accepts_known():
    old = _incident().model_dump(mode="python")
    old.pop("subtype", None)
    new = _incident(subtype="weather").model_dump(mode="python")
    merged, _ = merge_incident_docs(old, new)
    assert merged["subtype"] == "weather"


def test_subtype_absent_key_in_new_preserves_known():
    old = _incident(subtype="accident").model_dump(mode="python")
    new = _incident().model_dump(mode="python")
    new.pop("subtype", None)
    merged, _ = merge_incident_docs(old, new)
    assert merged["subtype"] == "accident"

def test_subtype_unknown_incoming_preserves_known_and_does_not_crash():
    # P2-1/P2-4: unknown incoming value is ignored by merge.
    old = _incident(subtype="road_closure").model_dump(mode="python")
    new = _incident(subtype="road_closure").model_dump(mode="python")
    new["subtype"] = "future_subtype_not_in_catalog"
    merged, _ = merge_incident_docs(old, new)
    assert merged["subtype"] == "road_closure"


def test_model_read_tolerates_missing_null_and_unknown_subtype():
    # P2-1: old Mongo docs / unknown values must not break Incident reads.
    base = _incident().model_dump(mode="python")

    # Old doc without subtype field.
    old_doc = dict(base)
    old_doc.pop("subtype", None)
    inc = Incident.model_validate(old_doc)
    assert inc.subtype is None

    # Explicit null.
    null_doc = dict(base)
    null_doc["subtype"] = None
    inc = Incident.model_validate(null_doc)
    assert inc.subtype is None

    # Unknown/out-of-catalog value: normalize to None, preserve original in raw.
    bad_doc = dict(base)
    bad_doc["subtype"] = "legacy_weird_value"
    bad_doc["raw"] = {"sourceKey": "dgt_incidents_v37"}
    inc = Incident.model_validate(bad_doc)
    assert inc.subtype is None
    assert inc.raw["sourceKey"] == "dgt_incidents_v37"
    assert inc.raw["subtypeOriginalUnknown"] == "legacy_weird_value"


def test_model_unknown_subtype_with_raw_missing_preserves_original():
    # P2-1 edge: raw absent -> create raw dict with original unknown subtype.
    base = _incident().model_dump(mode="python")
    doc = dict(base)
    doc["subtype"] = "legacy_weird_value"
    doc.pop("raw", None)
    inc = Incident.model_validate(doc)
    assert inc.subtype is None
    assert inc.raw["subtypeOriginalUnknown"] == "legacy_weird_value"


def test_model_unknown_subtype_does_not_mask_invalid_raw():
    # Fase 4.2 finding: unknown subtype must NOT replace invalid raw.
    import pydantic

    base = _incident().model_dump(mode="python")

    for bad_raw in (None, "bad", ["bad"], 123):
        doc = dict(base)
        doc["subtype"] = "legacy_weird_value"
        doc["raw"] = bad_raw
        with pytest.raises(pydantic.ValidationError) as exc:
            Incident.model_validate(doc)
        # The error must be about raw, not swallowed/masked.
        assert any(err["loc"] == ("raw",) or err["loc"][0] == "raw" for err in exc.value.errors())


def test_model_unknown_subtype_does_not_mutate_original_input():
    base = _incident().model_dump(mode="python")
    original_raw = {"sourceKey": "dgt_incidents_v37", "nested": {"a": 1}}
    doc = {"subtype": "legacy_weird_value", "raw": original_raw, **{k: v for k, v in base.items() if k not in ("subtype", "raw")}}
    _ = Incident.model_validate(doc)
    assert original_raw == {"sourceKey": "dgt_incidents_v37", "nested": {"a": 1}}
    assert "subtypeOriginalUnknown" not in original_raw
    assert doc["subtype"] == "legacy_weird_value"
    assert doc["raw"] is original_raw
