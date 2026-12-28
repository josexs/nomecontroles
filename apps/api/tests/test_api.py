from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import Incident, SourceRef, compute_freshness
from nomecontroles_api.repositories.memory import InMemoryIncidentRepository, InMemorySourceStatusRepository


def make_app():
    settings = Settings(
        APP_ENV="test",
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
        MONGODB_URI="",
        CORS_ORIGINS="http://localhost:3100",
    )
    app = create_app(settings)
    return app


def seed(app):
    repo: InMemoryIncidentRepository = app.state.services.incident_repo
    status_repo: InMemorySourceStatusRepository = app.state.services.source_status_repo
    now = datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc)
    incidents = [
        Incident(
            id="dgt:1",
            sourceId="sit:1:rec:1",
            road="A-6",
            title="Obras",
            description="Obras de mantenimiento",
            location="Madrid km 10",
            province="Madrid",
            severity="minor",
            status="active",
            category="works",
            reportedAt=now,
            updatedAt=now,
            source=SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official"),
            observedAt=now,
            freshness="live",
            raw={"sourceKey": "dgt_incidents_v37"},
        ),
        Incident(
            id="dgt:2",
            sourceId="sit:1:rec:2",
            road="A-42",
            title="Accidente",
            description="Accidente",
            location="Toledo km 20",
            province="Toledo",
            severity="critical",
            status="active",
            category="accident",
            reportedAt=now,
            updatedAt=now,
            source=SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official"),
            observedAt=now,
            freshness="live",
            raw={"sourceKey": "dgt_incidents_v37"},
        ),
    ]
    repo.upsert_incidents("dgt_incidents_v37", incidents)
    from nomecontroles_api.domain.models import SourceStatus
    status_repo.upsert(SourceStatus(
        sourceKey="dgt_incidents_v37",
        name="DGT Incidents",
        kind="official",
        url="https://example.test",
        enabled=True,
        lastAttemptAt=now,
        lastSuccessAt=now,
        lastRecordCount=2,
        lastRunStatus="ok",
        freshness="live",
        staleAfterSeconds=300,
    ))
    return app


def test_health():
    app = make_app()
    with TestClient(app) as client:
        res = client.get("/health")
        assert res.status_code == 200
        body = res.json()
        assert body["data"]["status"] == "ok"



def test_list_incidents_and_filters():
    app = make_app()
    with TestClient(app) as client:
        seed(app)

        res = client.get("/api/v1/incidents", params={"lifecycle": "all"})
        assert res.status_code == 200
        body = res.json()
        assert body["meta"]["total"] == 2
        assert len(body["data"]) == 2

        res = client.get("/api/v1/incidents", params={"road": "A-6", "lifecycle": "all"})
        assert res.status_code == 200
        assert res.json()["meta"]["total"] == 1
        assert res.json()["data"][0]["road"] == "A-6"

        res = client.get("/api/v1/incidents", params={"province": "Toledo", "lifecycle": "all"})
        assert res.json()["meta"]["total"] == 1

        res = client.get("/api/v1/incidents", params={"severity": "critical", "lifecycle": "all"})
        assert res.json()["meta"]["total"] == 1

        res = client.get("/api/v1/incidents", params={"category": "works", "lifecycle": "all"})
        assert res.json()["meta"]["total"] == 1

        res = client.get("/api/v1/incidents", params={"status": "active", "limit": 1, "offset": 0, "lifecycle": "all"})
        body = res.json()
        assert body["meta"]["limit"] == 1
        assert body["meta"]["offset"] == 0
        assert len(body["data"]) == 1

        incident_repo: InMemoryIncidentRepository = app.state.services.incident_repo
        first = incident_repo.list_incidents(limit=1, offset=0)[0][0]
        incident_repo.upsert_incidents(
            "dgt_incidents_v37",
            [first.model_copy(update={"id": "dgt:3", "sourceId": "sit:1:rec:3", "road": "A-66"})],
        )
        res = client.get("/api/v1/incidents", params={"road": "A-6", "lifecycle": "all"})
        assert res.json()["meta"]["total"] == 1
        assert {item["road"] for item in res.json()["data"]} == {"A-6"}
        res = client.get("/api/v1/incidents", params={"road": "A-66", "lifecycle": "all"})
        assert res.json()["meta"]["total"] == 1



def test_get_incident_by_id_and_404():
    app = make_app()
    with TestClient(app) as client:
        seed(app)

        res = client.get("/api/v1/incidents/dgt:1")
        assert res.status_code == 200
        assert res.json()["data"]["id"] == "dgt:1"

        res = client.get("/api/v1/incidents/nope")
        assert res.status_code == 404
        body = res.json()
        assert body["error"]["code"] == "not_found"



def test_status_endpoint_reports_sources():
    app = make_app()
    with TestClient(app) as client:
        seed(app)
        res = client.get("/api/v1/status")
        assert res.status_code == 200
        body = res.json()
        assert body["data"]["status"] == "ok"
        assert len(body["data"]["sources"]) == 1
        src = body["data"]["sources"][0]
        assert src["sourceKey"] == "dgt_incidents_v37"
        assert src["lastRunStatus"] == "ok"
        assert src["lastRecordCount"] == 2
        assert "freshness" in src



def test_pagination_validation():
    app = make_app()
    with TestClient(app) as client:
        res = client.get("/api/v1/incidents", params={"limit": 999})
        assert res.status_code == 422

