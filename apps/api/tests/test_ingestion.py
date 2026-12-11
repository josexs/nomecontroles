from __future__ import annotations

from datetime import datetime, timezone

import httpx

from nomecontroles_api.adapters.dgt_datex2 import DGTDatex2IncidentAdapter
from nomecontroles_api.repositories.memory import InMemoryIncidentRepository, InMemorySourceStatusRepository
from nomecontroles_api.services.ingestion import IngestionService


SAMPLE = open("tests/fixtures/dgt_incidents_sample.xml", "rb").read()


class FakeAdapter(DGTDatex2IncidentAdapter):
    def __init__(self, payloads: list[bytes | Exception]):
        super().__init__(url="https://example.test/feed.xml")
        self._payloads = list(payloads)
        self.calls = 0

    def fetch_xml(self) -> bytes:
        self.calls += 1
        item = self._payloads.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def make_service(payloads: list[bytes | Exception]):
    incident_repo = InMemoryIncidentRepository()
    status_repo = InMemorySourceStatusRepository()
    adapter = FakeAdapter(payloads)
    svc = IngestionService(
        incident_repo=incident_repo,
        source_status_repo=status_repo,
        adapter=adapter,
        stale_after_seconds=300,
    )
    return svc, incident_repo, status_repo, adapter


def test_ingestion_upserts_and_updates_existing_records():
    svc, incident_repo, status_repo, _ = make_service([SAMPLE, SAMPLE])
    s1 = svc.run_dgt_incidents_once()
    assert s1.lastRunStatus == "ok"
    assert s1.lastRecordCount == 3

    items, total = incident_repo.list_incidents(limit=10, offset=0)
    assert total == 3

    # run again with same feed: should update, not duplicate
    s2 = svc.run_dgt_incidents_once()
    assert s2.lastRunStatus == "ok"
    items2, total2 = incident_repo.list_incidents(limit=10, offset=0)
    assert total2 == 3
    # IDs stable
    assert {i.id for i in items} == {i.id for i in items2}


def test_ingestion_marks_missing_active_incidents_as_cleared_on_success():
    # second payload only contains first two incidents
    xml = SAMPLE.decode("utf-8")
    # remove situation 1003 block
    trimmed = xml.split("  <!-- Record with missing optional fields -->")[0] + "</d2:payload>"
    svc, incident_repo, _status_repo, _ = make_service([SAMPLE, trimmed.encode("utf-8")])

    svc.run_dgt_incidents_once()
    _items, total = incident_repo.list_incidents(limit=10, offset=0)
    assert total == 3

    svc.run_dgt_incidents_once()
    items2, total2 = incident_repo.list_incidents(limit=10, offset=0)
    assert total2 == 3
    by_source = {i.sourceId: i for i in items2}
    assert by_source["sit:1001:rec:2001"].status == "active"
    assert by_source["sit:1003:rec:2003"].status == "cleared"


def test_ingestion_failure_does_not_delete_existing_data():
    svc, incident_repo, status_repo, _ = make_service([SAMPLE, RuntimeError("boom")])
    ok = svc.run_dgt_incidents_once()
    assert ok.lastRunStatus == "ok"

    bad = svc.run_dgt_incidents_once()
    assert bad.lastRunStatus == "error"
    assert bad.lastSuccessAt is not None  # previous success preserved
    assert bad.lastError is not None

    _items, total = incident_repo.list_incidents(limit=10, offset=0)
    assert total == 3  # data preserved


def test_ingestion_http_error_and_timeout_are_reported():
    timeout_exc = httpx.TimeoutException("timeout")
    svc, _incident_repo, status_repo, adapter = make_service([timeout_exc, timeout_exc, timeout_exc])
    status = svc.run_dgt_incidents_once()
    assert status.lastRunStatus == "error"
    assert "TimeoutException" in (status.lastError or "")
    # retries happened
    assert adapter.calls == 3


def test_ingestion_does_not_clear_when_feed_is_empty_but_valid():
    empty_xml = b"""<?xml version='1.0' encoding='UTF-8'?>
    <d2:payload xmlns:d2='http://levelC/schema/3/d2Payload' xmlns:com='http://levelC/schema/3/common'
      xmlns:sit='http://levelC/schema/3/situation' xmlns:xsi='http://www.w3.org/2001/XMLSchema-instance'
      xsi:type='sit:SituationPublication'><com:publicationTime>2026-12-11T20:36:50.000+01:00</com:publicationTime></d2:payload>"""
    svc, incident_repo, _status_repo, _ = make_service([SAMPLE, empty_xml])
    svc.run_dgt_incidents_once()
    _, total_before = incident_repo.list_incidents(limit=10, offset=0)
    assert total_before == 3

    svc.run_dgt_incidents_once()
    items_after, total_after = incident_repo.list_incidents(limit=10, offset=0)
    assert total_after == 3
    # Safety guard: empty valid publication does not mass-clear active incidents.
    assert all(i.status == "active" for i in items_after)
