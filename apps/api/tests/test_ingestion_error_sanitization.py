from __future__ import annotations

import logging

import httpx

from nomecontroles_api.adapters.dgt_datex2 import DGTDatex2IncidentAdapter
from nomecontroles_api.repositories.memory import InMemoryIncidentRepository, InMemorySourceStatusRepository
from nomecontroles_api.services.ingestion import IngestionService

SAMPLE = open("tests/fixtures/dgt_incidents_sample.xml", "rb").read()
SENSITIVE_URL = "https://user:pass123@nap.dgt.es/feed.xml?token=SECRET&apikey=SECRET2"


class FakeAdapter(DGTDatex2IncidentAdapter):
    def __init__(self, payloads: list[bytes | Exception]):
        super().__init__(url=SENSITIVE_URL)
        self._payloads = list(payloads)

    def fetch_xml(self) -> bytes:
        item = self._payloads.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def make_service(payloads):
    incident_repo = InMemoryIncidentRepository()
    status_repo = InMemorySourceStatusRepository()
    adapter = FakeAdapter(payloads)
    svc = IngestionService(
        incident_repo=incident_repo,
        source_status_repo=status_repo,
        adapter=adapter,
        stale_after_seconds=300,
    )
    return svc, incident_repo, status_repo


def _http_status_error():
    req = httpx.Request("GET", SENSITIVE_URL)
    resp = httpx.Response(503, request=req)
    return httpx.HTTPStatusError(f"Server error '{SENSITIVE_URL}'", request=req, response=resp)


def _connect_error():
    req = httpx.Request("GET", SENSITIVE_URL)
    return httpx.ConnectError(f"connection failed to {SENSITIVE_URL}", request=req)


def _timeout_error():
    req = httpx.Request("GET", SENSITIVE_URL)
    return httpx.ReadTimeout(f"timeout reading {SENSITIVE_URL}", request=req)


def _assert_no_sensitive(value: str | None):
    text = value or ""
    assert "SECRET" not in text
    assert "SECRET2" not in text
    assert "pass123" not in text
    assert "user:pass123@" not in text
    assert "token=" not in text.lower()


def test_http_error_does_not_expose_sensitive_url(caplog):
    caplog.set_level(logging.INFO)
    exc = _http_status_error()
    svc, _repo, status_repo = make_service([exc, exc, exc])
    status = svc.run_dgt_incidents_once()

    assert status.lastRunStatus == "error"
    _assert_no_sensitive(status.lastError)
    assert status.lastError == "http_error:503"

    stored = status_repo.get("dgt_incidents_v37")
    assert stored is not None
    _assert_no_sensitive(stored.lastError)

    # logs must not contain sensitive values
    for rec in caplog.records:
        _assert_no_sensitive(rec.getMessage())
        if rec.exc_info and rec.exc_info[1]:
            _assert_no_sensitive(str(rec.exc_info[1]))


def test_connection_error_does_not_expose_sensitive_url(caplog):
    caplog.set_level(logging.INFO)
    exc = _connect_error()
    svc, _repo, status_repo = make_service([exc, exc, exc])
    status = svc.run_dgt_incidents_once()

    assert status.lastRunStatus == "error"
    _assert_no_sensitive(status.lastError)
    assert status.lastError == "connection_error"
    _assert_no_sensitive(status_repo.get("dgt_incidents_v37").lastError)
    for rec in caplog.records:
        _assert_no_sensitive(rec.getMessage())


def test_timeout_error_does_not_expose_sensitive_url(caplog):
    caplog.set_level(logging.INFO)
    exc = _timeout_error()
    svc, _repo, status_repo = make_service([exc, exc, exc])
    status = svc.run_dgt_incidents_once()

    assert status.lastRunStatus == "error"
    _assert_no_sensitive(status.lastError)
    assert status.lastError == "timeout"
    _assert_no_sensitive(status_repo.get("dgt_incidents_v37").lastError)
    for rec in caplog.records:
        _assert_no_sensitive(rec.getMessage())


def test_invalid_xml_error_is_sanitized():
    svc, _repo, status_repo = make_service([b"<not-xml", b"<not-xml", b"<not-xml"])
    status = svc.run_dgt_incidents_once()
    assert status.lastRunStatus == "error"
    assert status.lastError == "invalid_xml"
    _assert_no_sensitive(status_repo.get("dgt_incidents_v37").lastError)


def test_status_endpoint_does_not_expose_sensitive_last_error(monkeypatch):
    from fastapi.testclient import TestClient
    from nomecontroles_api.api.app import create_app
    from nomecontroles_api.core.config import Settings

    app = create_app(
        Settings(
            APP_ENV="test",
            DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
            DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
            MONGODB_URI="",
        )
    )
    with TestClient(app) as client:
        # Replace ingestion adapter with one that raises sensitive error
        svc = app.state.services.ingestion
        exc = _http_status_error()
        svc.adapter = FakeAdapter([exc, exc, exc])
        svc.run_dgt_incidents_once()

        res = client.get("/api/v1/status")
        assert res.status_code == 200
        body = res.json()
        sources = {s["sourceKey"]: s for s in body["data"]["sources"]}
        source = sources["dgt_incidents_v37"]
        _assert_no_sensitive(source.get("lastError"))
        assert source["lastError"] == "http_error:503"
        # also ensure no sensitive URL in whole payload
        _assert_no_sensitive(str(body))
