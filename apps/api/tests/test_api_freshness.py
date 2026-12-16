from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import Incident, SourceRef
from nomecontroles_api.repositories.memory import InMemoryIncidentRepository


def _settings() -> Settings:
    return Settings(APP_ENV="test", DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0, DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0, MONGODB_URI="", CORS_ORIGINS="http://localhost:3100", DGT_INCIDENTS_STALE_AFTER_SECONDS=300)


def test_incident_freshness_is_computed_from_observed_at():
    app = create_app(_settings())
    with TestClient(app) as client:
        now = datetime.now(timezone.utc)
        old = now - timedelta(seconds=3600)
        repo: InMemoryIncidentRepository = app.state.services.incident_repo
        repo.upsert_incidents("dgt_incidents_v37", [
            Incident(
                id="dgt:old",
                sourceId="sit:old:rec:1",
                road="A-1",
                title="Vieja",
                description="",
                location="",
                province="Madrid",
                severity="minor",
                status="active",
                category="works",
                reportedAt=old,
                updatedAt=old,
                observedAt=old,
                source=SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official"),
                freshness="live",
                raw={"sourceKey": "dgt_incidents_v37"},
            ),
            Incident(
                id="dgt:fresh",
                sourceId="sit:fresh:rec:1",
                road="A-2",
                title="Fresca",
                description="",
                location="",
                province="Madrid",
                severity="minor",
                status="active",
                category="works",
                reportedAt=now,
                updatedAt=now,
                observedAt=now,
                source=SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official"),
                freshness="live",
                raw={"sourceKey": "dgt_incidents_v37"},
            ),
        ])
        res = client.get("/api/v1/incidents", params={"limit": 10, "lifecycle": "all"})
        assert res.status_code == 200
        items = {i["id"]: i for i in res.json()["data"]}
        # Old incident must not be reported as live even though it was stored as live.
        assert items["dgt:old"]["freshness"] == "stale"
        assert items["dgt:fresh"]["freshness"] == "live"


def test_incident_detail_freshness_is_computed_from_observed_at():
    app = create_app(_settings())
    with TestClient(app) as client:
        old = datetime.now(timezone.utc) - timedelta(seconds=3600)
        repo: InMemoryIncidentRepository = app.state.services.incident_repo
        repo.upsert_incidents("dgt_incidents_v37", [
            Incident(
                id="dgt:old2",
                sourceId="sit:old2:rec:1",
                road="A-1",
                title="Vieja",
                description="",
                location="",
                province="Madrid",
                severity="minor",
                status="active",
                category="works",
                reportedAt=old,
                updatedAt=old,
                observedAt=old,
                source=SourceRef(name="DGT (NAP DATEX2 v3.7 incidents)", kind="official"),
                freshness="live",
                raw={"sourceKey": "dgt_incidents_v37"},
            ),
        ])
        res = client.get("/api/v1/incidents/dgt:old2")
        assert res.status_code == 200
        assert res.json()["data"]["freshness"] == "stale"
