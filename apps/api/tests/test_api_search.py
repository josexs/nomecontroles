from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import Camera, GeoJSONGeometry, Incident, SourceRef, SpeedControl


def make_app(**overrides):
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


NOW = datetime.now(timezone.utc)
SOURCE = SourceRef(name="DGT (test)", kind="official")


def seed(app):
    incident_repo = app.state.services.incident_repo
    camera_repo = app.state.services.camera_repo
    speed_repo = app.state.services.speed_control_repo
    incident_repo.upsert_incidents(
        "k",
        [
            Incident(
                id="inc-a6", sourceId="a6", road="A-6", title="Retención en A-6",
                description="Obras a la altura del túnel", location="Madrid, km 18",
                province="Madrid", municipality="Madrid", severity="moderate",
                status="active", category="works", source=SOURCE, observedAt=NOW,
                freshness="live", raw={},
            ),
            Incident(
                id="inc-ap7", sourceId="ap7", road="AP-7", title="Accidente leve",
                description="Un carril cortado", location="Tarragona",
                province="Tarragona", severity="minor", status="active",
                category="accident", source=SOURCE, observedAt=NOW,
                freshness="live", raw={},
            ),
        ],
    )
    camera_repo.upsert_cameras(
        "k",
        [
            Camera(
                id="dgtcam:1", sourceId="1", name="A-6 · Las Rozas", road="A-6",
                province="Madrid", direction="positive", status="unknown",
                geometry=GeoJSONGeometry(type="Point", coordinates=[-3.9, 40.5]),
                source=SOURCE, observedAt=NOW, freshness="live", raw={},
            ),
        ],
    )
    speed_repo.upsert_speed_controls(
        "k",
        [
            SpeedControl(
                id="dgrad:cab1", sourceId="CAB1", kind="fixed", name="Z-40 · km 26,6",
                road="Z-40", kilometerPoint=26.6, province="Zaragoza",
                geometry=GeoJSONGeometry(type="Point", coordinates=[-0.9, 41.6]),
                source=SOURCE, observedAt=NOW, freshness="live", raw={},
            ),
        ],
    )


def test_q_matches_each_category_by_text():
    app = make_app()
    with TestClient(app) as client:
        seed(app)
        res = client.get("/api/v1/incidents", params={"q": "túnel"})
        assert res.json()["meta"]["total"] == 1
        assert res.json()["data"][0]["id"] == "inc-a6"

        res = client.get("/api/v1/cameras", params={"q": "rozas"})
        assert res.json()["meta"]["total"] == 1

        res = client.get("/api/v1/speed-controls", params={"q": "z-40"})
        assert res.json()["meta"]["total"] == 1


def test_q_is_case_insensitive_and_literal():
    app = make_app()
    with TestClient(app) as client:
        seed(app)
        # Case-insensitive substring.
        res = client.get("/api/v1/incidents", params={"q": "RETENCIÓN"})
        assert res.json()["meta"]["total"] == 1
        # Regex metacharacters in road names match literally (no 500, no wildcard).
        res = client.get("/api/v1/incidents", params={"q": "A-6"})
        assert res.status_code == 200
        assert res.json()["meta"]["total"] == 1
        res = client.get("/api/v1/incidents", params={"q": "A-6.*"})
        assert res.json()["meta"]["total"] == 0


def test_blank_q_means_no_filter_and_combines_with_exact_filters():
    app = make_app()
    with TestClient(app) as client:
        seed(app)
        res = client.get("/api/v1/incidents", params={"q": "   "})
        assert res.json()["meta"]["total"] == 2
        res = client.get("/api/v1/incidents", params={"road": "AP-7", "q": "accidente"})
        assert res.json()["meta"]["total"] == 1
        res = client.get("/api/v1/incidents", params={"road": "AP-7", "q": "túnel"})
        assert res.json()["meta"]["total"] == 0


def test_q_too_long_is_rejected():
    app = make_app()
    with TestClient(app) as client:
        res = client.get("/api/v1/incidents", params={"q": "x" * 101})
        assert res.status_code == 422
        res = client.get("/api/v1/cameras", params={"q": "x" * 101})
        assert res.status_code == 422
        res = client.get("/api/v1/speed-controls", params={"q": "x" * 101})
        assert res.status_code == 422


def test_q_does_not_leak_across_categories():
    app = make_app()
    with TestClient(app) as client:
        seed(app)
        # "rozas" only exists on the camera; incidents/speed-controls stay empty.
        assert client.get("/api/v1/incidents", params={"q": "rozas"}).json()["meta"]["total"] == 0
        assert client.get("/api/v1/speed-controls", params={"q": "rozas"}).json()["meta"]["total"] == 0


def test_road_identifier_query_does_not_match_other_road_numbers():
    app = make_app()
    with TestClient(app) as client:
        incident_repo = app.state.services.incident_repo
        incident_repo.upsert_incidents(
            "k",
            [
                Incident(
                    id="inc-a66", sourceId="a66", road="A-66", title="Obra A-66",
                    description="desc", location="León", province="León", severity="minor",
                    status="active", category="works", source=SOURCE, observedAt=NOW,
                    freshness="live", raw={},
                ),
                Incident(
                    id="inc-a67", sourceId="a67", road="A-67", title="Obra A-67",
                    description="desc", location="Palencia", province="Palencia", severity="minor",
                    status="active", category="works", source=SOURCE, observedAt=NOW,
                    freshness="live", raw={},
                ),
                Incident(
                    id="inc-a6b", sourceId="a6b", road="A-6", title="Obra A-6",
                    description="desc", location="Madrid", province="Madrid", severity="minor",
                    status="active", category="works", source=SOURCE, observedAt=NOW,
                    freshness="live", raw={},
                ),
            ],
        )
        for q in ("A-6", "A6", "a 6", "a-6"):
            res = client.get("/api/v1/incidents", params={"q": q})
            assert res.status_code == 200
            ids = {item["id"] for item in res.json()["data"]}
            assert "inc-a6b" in ids
            assert "inc-a66" not in ids
            assert "inc-a67" not in ids
            assert res.json()["meta"]["total"] == 1

        # A-66 still finds A-66
        res = client.get("/api/v1/incidents", params={"q": "A-66"})
        ids = {item["id"] for item in res.json()["data"]}
        assert ids == {"inc-a66"}

        # M-506 must not match M-50
        incident_repo.upsert_incidents("k", [
            Incident(
                id="inc-m50", sourceId="m50", road="M-50", title="Obra M-50",
                description="desc", location="Madrid", province="Madrid", severity="minor",
                status="active", category="works", source=SOURCE, observedAt=NOW,
                freshness="live", raw={},
            ),
            Incident(
                id="inc-m506", sourceId="m506", road="M-506", title="Obra M-506",
                description="desc", location="Madrid", province="Madrid", severity="minor",
                status="active", category="works", source=SOURCE, observedAt=NOW,
                freshness="live", raw={},
            ),
        ])
        res = client.get("/api/v1/incidents", params={"q": "M-50"})
        ids = {item["id"] for item in res.json()["data"]}
        assert "inc-m50" in ids
        assert "inc-m506" not in ids


def test_road_identifier_roman_numerals_closed_set():
    app = make_app()
    with TestClient(app) as client:
        incident_repo = app.state.services.incident_repo
        incident_repo.upsert_incidents(
            "k",
            [
                Incident(id="inc-n1", sourceId="n1", road="N-I", title="Obra N-I", description="desc", location="Madrid", province="Madrid", severity="minor", status="active", category="works", source=SOURCE, observedAt=NOW, freshness="live", raw={}),
                Incident(id="inc-n2", sourceId="n2", road="N-II", title="Obra N-II", description="desc", location="Madrid", province="Madrid", severity="minor", status="active", category="works", source=SOURCE, observedAt=NOW, freshness="live", raw={}),
                Incident(id="inc-n2a", sourceId="n2a", road="N-IIA", title="Obra N-IIA", description="desc", location="Madrid", province="Madrid", severity="minor", status="active", category="works", source=SOURCE, observedAt=NOW, freshness="live", raw={}),
                Incident(id="inc-n3", sourceId="n3", road="N-III", title="Obra N-III", description="desc", location="Madrid", province="Madrid", severity="minor", status="active", category="works", source=SOURCE, observedAt=NOW, freshness="live", raw={}),
                Incident(id="inc-n4", sourceId="n4", road="N-IV", title="Obra N-IV", description="desc", location="Madrid", province="Madrid", severity="minor", status="active", category="works", source=SOURCE, observedAt=NOW, freshness="live", raw={}),
                Incident(id="inc-n6", sourceId="n6", road="N-VI", title="Obra N-VI", description="desc", location="Madrid", province="Madrid", severity="minor", status="active", category="works", source=SOURCE, observedAt=NOW, freshness="live", raw={}),
            ],
        )

        def ids_for(q):
            res = client.get("/api/v1/incidents", params={"q": q})
            assert res.status_code == 200
            return {item["id"] for item in res.json()["data"]}

        assert ids_for("N-II") == {"inc-n2"}
        assert ids_for("N-III") == {"inc-n3"}
        assert ids_for("N-IV") == {"inc-n4"}
        assert ids_for("N-VI") == {"inc-n6"}
        assert ids_for("N-I") == {"inc-n1"}
        # N-II must not match N-IIA (not equivalent unless explicit rule)
        assert "inc-n2a" not in ids_for("N-II")
        # N-IIA as query is not recognized as road-id pattern; text fallback may match literally
        # but must not be treated as equivalent to N-II.
        assert "inc-n2" not in ids_for("N-IIA")
