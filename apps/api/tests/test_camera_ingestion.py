from __future__ import annotations

import httpx

from nomecontroles_api.adapters.dgt_cameras import DGTCameraAdapter
from nomecontroles_api.repositories.memory import InMemoryCameraRepository, InMemorySourceStatusRepository
from nomecontroles_api.services.camera_ingestion import CameraIngestionService


SAMPLE = open("tests/fixtures/dgt_cameras_sample.xml", "rb").read()


class FakeAdapter(DGTCameraAdapter):
    def __init__(self, payloads: list[bytes | Exception]):
        super().__init__(url="https://example.test/camaras.xml")
        self._payloads = list(payloads)
        self.calls = 0

    def fetch_xml(self) -> bytes:
        self.calls += 1
        item = self._payloads.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def make_service(payloads: list[bytes | Exception]):
    camera_repo = InMemoryCameraRepository()
    status_repo = InMemorySourceStatusRepository()
    adapter = FakeAdapter(payloads)
    svc = CameraIngestionService(
        camera_repo=camera_repo,
        source_status_repo=status_repo,
        adapter=adapter,
        stale_after_seconds=300,
    )
    return svc, camera_repo, status_repo, adapter


def test_camera_ingestion_upserts_and_updates():
    svc, camera_repo, _status_repo, _ = make_service([SAMPLE, SAMPLE])
    s1 = svc.run_dgt_cameras_once()
    assert s1.lastRunStatus == "ok"
    assert s1.lastRecordCount == 3

    items, total = camera_repo.list_cameras(limit=10, offset=0)
    assert total == 3

    s2 = svc.run_dgt_cameras_once()
    assert s2.lastRunStatus == "ok"
    _items2, total2 = camera_repo.list_cameras(limit=10, offset=0)
    assert total2 == 3
    assert {i.id for i in items} == {i.id for i in _items2}


def test_camera_ingestion_does_not_delete_missing_on_partial_publication():
    """A valid but partial catalog must NOT delete cameras missing from it."""
    xml = SAMPLE.decode("utf-8")
    end_first = xml.index("</ns2:device>") + len("</ns2:device>")
    trimmed = xml[:end_first] + "\n</d2:payload>"
    svc, camera_repo, _status_repo, _ = make_service([SAMPLE, trimmed.encode("utf-8")])

    svc.run_dgt_cameras_once()
    _, total = camera_repo.list_cameras(limit=10, offset=0)
    assert total == 3

    svc.run_dgt_cameras_once()
    _, total2 = camera_repo.list_cameras(limit=10, offset=0)
    assert total2 == 3


def test_camera_ingestion_failure_keeps_previous_and_reports_safe_error():
    timeout_exc = httpx.TimeoutException("timeout")
    svc, camera_repo, status_repo, adapter = make_service([SAMPLE, timeout_exc, timeout_exc, timeout_exc])
    ok_status = svc.run_dgt_cameras_once()
    assert ok_status.lastRunStatus == "ok"

    err_status = svc.run_dgt_cameras_once()
    assert err_status.lastRunStatus == "error"
    assert err_status.lastError == "timeout"
    assert adapter.calls == 1 + 3

    # Existing cameras are preserved.
    _, total = camera_repo.list_cameras(limit=10, offset=0)
    assert total == 3
    stored = status_repo.get("dgt_cameras_v37")
    assert stored is not None
    assert stored.lastRunStatus == "error"
