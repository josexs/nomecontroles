"""T4 API tests: lifecycle filter, temporal filters, sort and traceability fields.

Hermetic: in-memory backend through TestClient (no Atlas, no network).
Boundary-exact assertions live at repository level with a fixed ``now``
(see ``test_repo_lifecycle_equivalence_*``); HTTP tests use comfortable
margins because the endpoint owns its clock.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import mongomock
import pytest
from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import Incident, SourceRef, compute_lifecycle
from nomecontroles_api.repositories.memory import InMemoryIncidentRepository
from nomecontroles_api.repositories.mongo import MongoIncidentRepository

NOW = datetime(2026, 12, 14, 9, 30, tzinfo=timezone.utc)
SOURCE = SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official")


def _fresh():
    """A timestamp fresh relative to the real test clock (for HTTP tests).

    The endpoint owns its clock, so records expected to read as ``current``
    must be observed moments ago in real time, not at the fixed ``NOW``.
    """
    return datetime.now(timezone.utc)


def _make_app(**overrides):
    base = dict(
        APP_ENV="test",
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
        MONGODB_URI="",
        CORS_ORIGINS="http://localhost:3100",
    )
    base.update(overrides)
    return create_app(Settings(**base))


def _incident(i: int, **overrides):
    base = dict(
        id=f"dgt:{i}",
        sourceId=f"sit:s:rec:{i}",
        road="A-6",
        title=f"Incidencia {i}",
        source=SOURCE,
        observedAt=NOW - timedelta(minutes=10),
        status="active",
        raw={"sourceKey": "dgt_incidents_v37"},
    )
    base.update(overrides)
    return Incident(**base)


def _seed(client: TestClient, incidents):
    repo = client.app.state.services.incident_repo
    repo.upsert_incidents("dgt_incidents_v37", incidents)


# --- lifecycle filter through HTTP -------------------------------------------


def test_lifecycle_filter_each_value():
    app = _make_app()
    with TestClient(app) as client:
        _seed(
            client,
            [
                _incident(1, observedAt=_fresh()),  # current (fresh)
                _incident(2, observedAt=NOW - timedelta(hours=2)),  # unseen
                _incident(3, observedAt=NOW - timedelta(hours=2), resolvedAt=NOW - timedelta(days=1)),  # resolved
                _incident(4, observedAt=None, resolvedAt=NOW - timedelta(days=100)),  # historic
            ],
        )
        # A second resolution with an old observedAt stays resolved, not unseen.
        for value, expected_ids in [
            ("current", ["dgt:1"]),
            ("unseen", ["dgt:2"]),
            ("resolved", ["dgt:3"]),
            ("historic", ["dgt:4"]),
        ]:
            res = client.get("/api/v1/incidents", params={"lifecycle": value})
            assert res.status_code == 200, value
            assert [i["id"] for i in res.json()["data"]] == expected_ids, value
            assert res.json()["meta"]["total"] == len(expected_ids), value


def test_lifecycle_filter_invalid_value_rejected():
    app = _make_app()
    with TestClient(app) as client:
        res = client.get("/api/v1/incidents", params={"lifecycle": "bogus"})
        assert res.status_code == 422


def test_no_lifecycle_filter_keeps_current_and_unseen():
    app = _make_app()
    with TestClient(app) as client:
        _seed(client, [_incident(1, observedAt=_fresh()), _incident(2, observedAt=NOW - timedelta(days=2))])
        res = client.get("/api/v1/incidents", params={"limit": 100})
        assert res.status_code == 200
        # Default behavior unchanged: no silent volume reduction.
        assert res.json()["meta"]["total"] == 2
        assert {i["id"] for i in res.json()["data"]} == {"dgt:1", "dgt:2"}


def test_old_records_without_resolution_serialize_with_nulls():
    app = _make_app()
    with TestClient(app) as client:
        # A legacy-shaped record: observed long ago, never resolved, no run.
        # firstSeenAt is set on insert from the observing run (T2 rule);
        # resolvedAt/lastRunId stay absent.
        _seed(client, [_incident(1, observedAt=NOW - timedelta(days=2))])
        res = client.get("/api/v1/incidents/dgt:1")
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["resolvedAt"] is None
        assert data["lastRunId"] is None
        assert data["lifecycle"] == "unseen"


def test_mongo_doc_missing_t1_keys_reads_as_none():
    from nomecontroles_api.repositories.mongo import _incident_doc

    db = mongomock.MongoClient()["testdb"]
    repo = MongoIncidentRepository(db)
    doc = _incident_doc(_incident(1, observedAt=NOW - timedelta(days=2)))
    for key in ("firstSeenAt", "resolvedAt", "lastRunId"):
        doc.pop(key, None)  # simulate a pre-T2 stored document
    db["incidents"].insert_one(doc)
    stored = repo.get_incident("dgt:1")
    assert stored is not None
    assert stored.firstSeenAt is None
    assert stored.resolvedAt is None
    assert stored.lastRunId is None


def test_traceability_fields_exposed():
    app = _make_app()
    with TestClient(app) as client:
        _seed(
            client,
            [
                _incident(
                    1,
                    observedAt=_fresh(),
                    firstSeenAt=NOW - timedelta(days=1),
                    resolvedAt=None,
                )
            ],
        )
        # Simulate a traced run by stamping the run id directly.
        repo = client.app.state.services.incident_repo
        item = repo.get_incident("dgt:1")
        assert item is not None
        item.lastRunId = "run-abc"
        repo.upsert_incidents("dgt_incidents_v37", [item])
        res = client.get("/api/v1/incidents/dgt:1")
        data = res.json()["data"]
        assert data["firstSeenAt"] is not None
        assert data["lastRunId"] == "run-abc"
        assert data["lifecycle"] == "current"


def test_response_lifecycle_matches_single_request_timestamp():
    app = _make_app()
    with TestClient(app) as client:
        _seed(
            client,
            [
                _incident(1, observedAt=_fresh()),
                _incident(2, observedAt=NOW - timedelta(hours=1)),
                _incident(3, observedAt=datetime.now(timezone.utc) - timedelta(seconds=60), status="scheduled"),
                _incident(4, observedAt=None, resolvedAt=NOW - timedelta(days=200)),
            ],
        )
        res = client.get("/api/v1/incidents", params={"limit": 100})
        assert res.status_code == 200
        generated_at = datetime.fromisoformat(res.json()["meta"]["generatedAt"])
        for item in res.json()["data"]:
            expected = compute_lifecycle(
                status=item["status"],
                observed_at=datetime.fromisoformat(item["observedAt"]) if item["observedAt"] else None,
                resolved_at=datetime.fromisoformat(item["resolvedAt"]) if item["resolvedAt"] else None,
                now=generated_at,
            )
            assert item["lifecycle"] == expected, item["id"]
        # A current record is always live (shared timestamp, shared threshold).
        by_id = {item["id"]: item for item in res.json()["data"]}
        assert by_id["dgt:1"]["freshness"] == "live"
        assert by_id["dgt:3"]["freshness"] == "live"  # live but unseen: scheduled


def test_default_sort_is_observed_desc_and_updated_is_legacy():
    app = _make_app()
    with TestClient(app) as client:
        _seed(
            client,
            [
                # Newer observation, older source version...
                _incident(1, observedAt=_fresh(), updatedAt=NOW - timedelta(days=5)),
                # ...vs older observation, newer source version.
                _incident(2, observedAt=NOW - timedelta(hours=1), updatedAt=NOW - timedelta(minutes=1)),
                _incident(3, observedAt=NOW - timedelta(days=1), updatedAt=NOW - timedelta(days=1)),
            ],
        )
        res = client.get("/api/v1/incidents", params={"limit": 100})
        assert [i["id"] for i in res.json()["data"]] == ["dgt:1", "dgt:2", "dgt:3"]
        res = client.get("/api/v1/incidents", params={"limit": 100, "sort": "updated"})
        assert [i["id"] for i in res.json()["data"]] == ["dgt:2", "dgt:3", "dgt:1"]
        res = client.get("/api/v1/incidents", params={"sort": "bogus"})
        assert res.status_code == 422


def test_temporal_and_resolved_filters_and_pagination():
    app = _make_app()
    with TestClient(app) as client:
        _seed(
            client,
            [
                _incident(1, observedAt=_fresh()),
                _incident(2, observedAt=NOW - timedelta(hours=2)),
                _incident(3, observedAt=NOW - timedelta(days=1)),
                _incident(4, observedAt=NOW - timedelta(hours=2), resolvedAt=NOW - timedelta(days=1)),
            ],
        )
        res = client.get(
            "/api/v1/incidents",
            params={"observed_after": (NOW - timedelta(hours=3)).isoformat(), "limit": 100},
        )
        assert {i["id"] for i in res.json()["data"]} == {"dgt:1", "dgt:2", "dgt:4"}
        res = client.get(
            "/api/v1/incidents",
            params={"observed_before": (NOW - timedelta(hours=3)).isoformat(), "limit": 100},
        )
        assert {i["id"] for i in res.json()["data"]} == {"dgt:3"}
        res = client.get("/api/v1/incidents", params={"resolved": "true", "limit": 100})
        assert [i["id"] for i in res.json()["data"]] == ["dgt:4"]
        res = client.get("/api/v1/incidents", params={"resolved": "false", "limit": 100})
        assert {i["id"] for i in res.json()["data"]} == {"dgt:1", "dgt:2", "dgt:3"}
        # Pagination applies over the filtered set, with coherent totals.
        res = client.get("/api/v1/incidents", params={"lifecycle": "current"})
        assert res.json()["meta"]["total"] == 1
        res = client.get("/api/v1/incidents", params={"lifecycle": "unseen", "limit": 1, "offset": 0})
        assert res.json()["meta"]["total"] == 2
        assert len(res.json()["data"]) == 1
        res = client.get("/api/v1/incidents", params={"lifecycle": "unseen", "limit": 1, "offset": 2})
        assert res.json()["data"] == []
        # Lifecycle composes with the pre-existing filters (AND semantics).
        res = client.get("/api/v1/incidents", params={"lifecycle": "current", "status": "scheduled"})
        assert res.json()["data"] == [] and res.json()["meta"]["total"] == 0


def test_lifecycle_combines_with_legacy_filters():
    app = _make_app()
    with TestClient(app) as client:
        _seed(
            client,
            [
                _incident(1, observedAt=_fresh(), road="A-6", category="works"),
                _incident(2, observedAt=_fresh(), road="A-42", category="works"),
                _incident(3, observedAt=NOW - timedelta(days=1), road="A-6", category="works"),
            ],
        )
        res = client.get("/api/v1/incidents", params={"lifecycle": "current", "road": "A-6"})
        assert [i["id"] for i in res.json()["data"]] == ["dgt:1"]
        res = client.get("/api/v1/incidents", params={"lifecycle": "current", "q": "A-42"})
        assert [i["id"] for i in res.json()["data"]] == ["dgt:2"]


# --- repository equivalence: mongo translation vs domain function -------------


def _boundary_records():
    return [
        _incident(1, observedAt=NOW - timedelta(seconds=300)),  # exactly fresh -> current
        _incident(2, observedAt=NOW - timedelta(seconds=301)),  # just stale -> unseen
        _incident(3, observedAt=NOW - timedelta(seconds=10), status="scheduled"),  # unseen
        _incident(4, observedAt=NOW - timedelta(seconds=10), status="cleared"),  # unseen (no resolvedAt)
        _incident(5, observedAt=None),  # unseen
        _incident(6, observedAt=NOW - timedelta(seconds=10), resolvedAt=NOW - timedelta(days=90)),  # resolved (exact)
        _incident(7, observedAt=None, resolvedAt=NOW - timedelta(days=90, seconds=1)),  # historic
        _incident(8, observedAt=NOW - timedelta(days=200), status="active", updatedAt=NOW),  # unseen, old
        _incident(9, observedAt=NOW, status="unknown"),  # unseen
    ]


def _seed_repos():
    memory = InMemoryIncidentRepository()
    mongo = MongoIncidentRepository(mongomock.MongoClient()["testdb"])
    mongo.ensure_indexes()
    records = _boundary_records()
    memory.upsert_incidents("k", records)
    mongo.upsert_incidents("k", records)
    return memory, mongo


@pytest.mark.parametrize("value", ["current", "unseen", "resolved", "historic"])
def test_repo_lifecycle_equivalence_between_backends(value):
    memory, mongo = _seed_repos()
    expected = {
        "current": {"dgt:1"},
        "unseen": {"dgt:2", "dgt:3", "dgt:4", "dgt:5", "dgt:8", "dgt:9"},
        "resolved": {"dgt:6"},
        "historic": {"dgt:7"},
    }[value]
    for name, repo in (("memory", memory), ("mongo", mongo)):
        items, total = repo.list_incidents(lifecycle=value, lifecycle_now=NOW, limit=100)
        assert {i.id for i in items} == expected, name
        assert total == len(expected), name
        for item in items:
            assert (
                compute_lifecycle(status=item.status, observed_at=item.observedAt, resolved_at=item.resolvedAt, now=NOW)
                == value
            ), (name, item.id)


def test_repo_lifecycle_order_is_observed_desc_on_both_backends():
    memory, mongo = _seed_repos()
    for name, repo in (("memory", memory), ("mongo", mongo)):
        items, _ = repo.list_incidents(limit=100)
        ids = [i.id for i in items]
        # Strictly newest first; the three NOW-10s records in any order;
        # then the exact-boundary record, then older, nulls last.
        assert ids[0] == "dgt:9", name
        assert set(ids[1:4]) == {"dgt:3", "dgt:4", "dgt:6"}, name
        assert ids[4:6] == ["dgt:1", "dgt:2"], name
        assert ids[6] == "dgt:8", name
        assert set(ids[7:]) == {"dgt:5", "dgt:7"}, name


# --- stable total order (timestamp ties) ---------------------------------------


def _tie_records():
    # Same observedAt AND same updatedAt AND same reportedAt: only the id
    # distinguishes them.
    return [
        _incident(3, observedAt=NOW, updatedAt=NOW, reportedAt=NOW),
        _incident(1, observedAt=NOW, updatedAt=NOW, reportedAt=NOW),
        _incident(2, observedAt=NOW, updatedAt=NOW, reportedAt=NOW),
    ]


def _seed_ties_reversed():
    """Same records in opposite insertion order per backend.

    If the tiebreaker (not insertion order) governs, both backends return
    the identical sequence.
    """
    memory = InMemoryIncidentRepository()
    mongo = MongoIncidentRepository(mongomock.MongoClient()["testdb"])
    mongo.ensure_indexes()
    records = _tie_records()
    memory.upsert_incidents("k", records)
    mongo.upsert_incidents("k", list(reversed(records)))
    return memory, mongo


@pytest.mark.parametrize("sort", ["observed", "updated"])
def test_stable_tiebreak_is_id_asc_on_both_backends(sort):
    memory, mongo = _seed_ties_reversed()
    for name, repo in (("memory", memory), ("mongo", mongo)):
        items, total = repo.list_incidents(limit=100, sort=sort)
        assert [i.id for i in items] == ["dgt:1", "dgt:2", "dgt:3"], name
        assert total == 3, name
        # Repeated requests return the identical sequence.
        again, _ = repo.list_incidents(limit=100, sort=sort)
        assert [i.id for i in again] == [i.id for i in items], name


def test_consecutive_pages_cover_ties_without_dup_or_gap():
    memory, mongo = _seed_ties_reversed()
    for name, repo in (("memory", memory), ("mongo", mongo)):
        seen: list[str] = []
        offset = 0
        while True:
            page, total = repo.list_incidents(limit=2, offset=offset)
            assert total == 3, name
            if not page:
                break
            seen.extend(i.id for i in page)
            offset += 2
            assert offset <= 6, name  # guard against runaway paging
        assert seen == ["dgt:1", "dgt:2", "dgt:3"], name


def test_tiebreak_applies_under_lifecycle_filter():
    memory, mongo = _seed_ties_reversed()
    for name, repo in (("memory", memory), ("mongo", mongo)):
        items, total = repo.list_incidents(lifecycle="current", lifecycle_now=NOW, limit=100)
        assert [i.id for i in items] == ["dgt:1", "dgt:2", "dgt:3"], name
        assert total == 3, name


def test_repo_lifecycle_contradictions_yield_empty_on_both_backends():
    memory, mongo = _seed_repos()
    for name, repo in (("memory", memory), ("mongo", mongo)):
        items, total = repo.list_incidents(lifecycle="current", status="cleared", lifecycle_now=NOW)
        assert items == [] and total == 0, name
        items, total = repo.list_incidents(lifecycle="resolved", resolved=False, lifecycle_now=NOW)
        assert items == [] and total == 0, name
        items, total = repo.list_incidents(lifecycle="unseen", resolved=True, lifecycle_now=NOW)
        assert items == [] and total == 0, name


def test_repo_temporal_and_sort_equivalence_between_backends():
    memory, mongo = _seed_repos()
    for name, repo in (("memory", memory), ("mongo", mongo)):
        items, total = repo.list_incidents(observed_after=NOW - timedelta(hours=1), limit=100)
        assert {i.id for i in items} == {"dgt:1", "dgt:2", "dgt:3", "dgt:4", "dgt:6", "dgt:9"}, name
        assert total == 6, name
        items, _ = repo.list_incidents(observed_before=NOW - timedelta(hours=1), limit=100)
        assert {i.id for i in items} == {"dgt:8"}, name
        items, _ = repo.list_incidents(resolved=True, limit=100)
        assert {i.id for i in items} == {"dgt:6", "dgt:7"}, name
        items, _ = repo.list_incidents(resolved=False, limit=100)
        assert "dgt:6" not in {i.id for i in items} and "dgt:7" not in {i.id for i in items}, name
        default_ids = [i.id for i in repo.list_incidents(limit=100)[0]]
        updated_ids = [i.id for i in repo.list_incidents(limit=100, sort="updated")[0]]
        # dgt:8 was observed 200 days ago but carries the newest source
        # version: the two orders genuinely diverge.
        assert "dgt:8" not in default_ids[:3], name
        assert updated_ids[0] == "dgt:8", name
    # Legacy updated sort keeps working on both backends (no crash, stable shape).
    assert memory.count() == mongo.count() == 9


def _seed_q_lifecycle_repos():
    memory = InMemoryIncidentRepository()
    mongo = MongoIncidentRepository(mongomock.MongoClient()["testdb"])
    mongo.ensure_indexes()
    incidents = [
        _incident(
            101,
            id="dgt:unseen-match",
            sourceId="sit:s:rec:101",
            status="active",
            road="A-6",
            title="Obra en calzada",
            observedAt=NOW - timedelta(days=3),  # stale active => unseen
        ),
        _incident(
            102,
            id="dgt:unseen-nomatch",
            sourceId="sit:s:rec:102",
            status="active",
            road="M-30",
            title="Corte por accidente",
            observedAt=NOW - timedelta(days=4),  # stale active => unseen
        ),
        _incident(
            103,
            id="dgt:current-match",
            sourceId="sit:s:rec:103",
            status="active",
            road="A-6",
            title="Retención",
            observedAt=NOW - timedelta(minutes=1),  # fresh active => current
        ),
        _incident(
            104,
            id="dgt:resolved-match",
            sourceId="sit:s:rec:104",
            status="cleared",
            road="A-6",
            title="Obra finalizada",
            observedAt=NOW - timedelta(days=1),
            resolvedAt=NOW - timedelta(hours=2),
        ),
        _incident(
            105,
            id="dgt:unseen-unknown-status",
            sourceId="sit:s:rec:105",
            status="unknown",
            road="A-6",
            title="Incidencia sin estado",
            observedAt=NOW - timedelta(minutes=1),  # recent but not active => unseen
        ),
    ]
    memory.upsert_incidents("dgt_incidents_v37", incidents)
    mongo.upsert_incidents("dgt_incidents_v37", incidents)
    return memory, mongo


def test_q_and_lifecycle_unseen_compose_on_both_backends():
    memory, mongo = _seed_q_lifecycle_repos()
    for name, repo in (("memory", memory), ("mongo", mongo)):
        # q without lifecycle: matches road A-6 across lifecycles.
        items, total = repo.list_incidents(q="A-6", limit=100, lifecycle_now=NOW)
        assert {i.id for i in items} == {
            "dgt:unseen-match",
            "dgt:current-match",
            "dgt:resolved-match",
            "dgt:unseen-unknown-status",
        }, name
        assert total == 4, name

        # lifecycle=unseen without q: returns unseen items regardless of text.
        items, total = repo.list_incidents(lifecycle="unseen", limit=100, lifecycle_now=NOW)
        assert {i.id for i in items} == {
            "dgt:unseen-match",
            "dgt:unseen-nomatch",
            "dgt:unseen-unknown-status",
        }, name
        assert total == 3, name

        # q combined with lifecycle=unseen: BOTH conditions apply.
        items, total = repo.list_incidents(q="A-6", lifecycle="unseen", limit=100, lifecycle_now=NOW)
        ids = {i.id for i in items}
        assert "dgt:unseen-match" in ids, name  # unseen + matches q
        assert "dgt:unseen-unknown-status" in ids, name  # unseen (non-active) + matches q
        assert "dgt:unseen-nomatch" not in ids, name  # unseen but does not match q
        assert "dgt:current-match" not in ids, name  # matches q but not unseen
        assert "dgt:resolved-match" not in ids, name  # matches q but resolved
        assert ids == {"dgt:unseen-match", "dgt:unseen-unknown-status"}, name
        assert total == 2, name

        # Text match inside an unseen incident field (title) also composes.
        items, total = repo.list_incidents(q="calzada", lifecycle="unseen", limit=100, lifecycle_now=NOW)
        assert [i.id for i in items] == ["dgt:unseen-match"], name
        assert total == 1, name

        # Non-matching text excludes unseen incidents.
        items, total = repo.list_incidents(q="no-existe", lifecycle="unseen", limit=100, lifecycle_now=NOW)
        assert items == [] and total == 0, name
