"""API tests: lifecycle filter, temporal filters, sort and traceability fields.

Hermetic: in-memory backend through TestClient (no Atlas, no network).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import mongomock
from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import Incident, SourceRef, compute_lifecycle
from nomecontroles_api.repositories.mongo import MongoIncidentRepository

NOW = datetime(2026, 12, 14, 9, 30, tzinfo=timezone.utc)
SOURCE = SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official")


def _fresh():
    """A timestamp fresh relative to the real test clock (for HTTP tests)."""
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


def test_lifecycle_filter_each_value():
    app = _make_app()
    with TestClient(app) as client:
        _seed(
            client,
            [
                _incident(1, observedAt=_fresh()),  # current
                _incident(2, observedAt=NOW - timedelta(hours=2)),  # unseen
                _incident(3, observedAt=NOW - timedelta(hours=2), resolvedAt=NOW - timedelta(days=1)),  # resolved
            ],
        )
        for value, expected_ids in [
            ("current", ["dgt:1"]),
            ("unseen", ["dgt:2"]),
            ("resolved", ["dgt:3"]),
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
        # historic no longer exists as a lifecycle state
        res = client.get("/api/v1/incidents", params={"lifecycle": "historic"})
        assert res.status_code == 422


def test_default_lifecycle_is_current():
    app = _make_app()
    with TestClient(app) as client:
        _seed(client, [_incident(1, observedAt=_fresh()), _incident(2, observedAt=NOW - timedelta(days=2))])
        res = client.get("/api/v1/incidents", params={"limit": 100})
        assert res.status_code == 200
        assert [i["id"] for i in res.json()["data"]] == ["dgt:1"]
        assert res.json()["meta"]["total"] == 1


def test_lifecycle_all_returns_all_states():
    app = _make_app()
    with TestClient(app) as client:
        _seed(client, [_incident(1, observedAt=_fresh()), _incident(2, observedAt=NOW - timedelta(days=2))])
        res = client.get("/api/v1/incidents", params={"limit": 100, "lifecycle": "all"})
        assert res.status_code == 200
        assert res.json()["meta"]["total"] == 2


def test_old_records_without_resolution_serialize_with_nulls():
    app = _make_app()
    with TestClient(app) as client:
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
        doc.pop(key, None)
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
            [_incident(1, observedAt=_fresh(), firstSeenAt=NOW - timedelta(days=1), resolvedAt=None)],
        )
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
        res = client.get("/api/v1/incidents", params={"limit": 100, "lifecycle": "all"})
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
        by_id = {item["id"]: item for item in res.json()["data"]}
        assert by_id["dgt:1"]["freshness"] == "live"
        assert by_id["dgt:1"]["lifecycle"] == "current"
        assert by_id["dgt:3"]["lifecycle"] == "unseen"  # scheduled even if fresh


def test_default_sort_is_observed_desc_and_updated_is_legacy():
    app = _make_app()
    with TestClient(app) as client:
        _seed(
            client,
            [
                _incident(1, observedAt=_fresh(), updatedAt=NOW - timedelta(days=5)),
                _incident(2, observedAt=NOW - timedelta(hours=1), updatedAt=NOW - timedelta(minutes=1)),
                _incident(3, observedAt=NOW - timedelta(days=1), updatedAt=NOW - timedelta(days=1)),
            ],
        )
        # unseen items need lifecycle=all (default current would hide 2/3)
        res = client.get("/api/v1/incidents", params={"limit": 100, "lifecycle": "all"})
        assert [i["id"] for i in res.json()["data"]] == ["dgt:1", "dgt:2", "dgt:3"]
        res = client.get("/api/v1/incidents", params={"limit": 100, "sort": "updated", "lifecycle": "all"})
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
            params={"observed_after": (NOW - timedelta(hours=3)).isoformat(), "limit": 100, "lifecycle": "all"},
        )
        assert {i["id"] for i in res.json()["data"]} == {"dgt:1", "dgt:2", "dgt:4"}
        res = client.get(
            "/api/v1/incidents",
            params={"observed_before": (NOW - timedelta(hours=3)).isoformat(), "limit": 100, "lifecycle": "all"},
        )
        assert {i["id"] for i in res.json()["data"]} == {"dgt:3"}
        res = client.get("/api/v1/incidents", params={"resolved": "true", "limit": 100, "lifecycle": "all"})
        assert [i["id"] for i in res.json()["data"]] == ["dgt:4"]
        res = client.get("/api/v1/incidents", params={"resolved": "false", "limit": 100, "lifecycle": "all"})
        assert {i["id"] for i in res.json()["data"]} == {"dgt:1", "dgt:2", "dgt:3"}
        res = client.get("/api/v1/incidents", params={"lifecycle": "current"})
        assert res.json()["meta"]["total"] == 1
        res = client.get("/api/v1/incidents", params={"lifecycle": "unseen", "limit": 1, "offset": 0})
        assert res.json()["meta"]["total"] == 2
        assert len(res.json()["data"]) == 1
        res = client.get("/api/v1/incidents", params={"lifecycle": "unseen", "limit": 1, "offset": 2})
        assert res.json()["data"] == []
        res = client.get("/api/v1/incidents", params={"lifecycle": "current", "status": "scheduled"})
        assert res.json()["data"] == [] and res.json()["meta"]["total"] == 0
