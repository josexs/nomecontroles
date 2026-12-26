from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone

import httpx

from nomecontroles_api.domain.models import Camera, GeoJSONGeometry, SourceRef
from nomecontroles_api.repositories.memory import InMemoryCameraImageCheckRepository, InMemoryCameraRepository
from nomecontroles_api.services.camera_image_probe import CameraImageProbeService, classify_probe, is_allowed_dgt_image_url


def _cam(source_id: str, image_url: str | None = "https://etraffic.dgt.es/camarasEtraffic/1.jpg") -> Camera:
    now = datetime(2026, 12, 21, 10, 0, tzinfo=timezone.utc)
    return Camera(
        id=f"dgtcam:{source_id}",
        sourceId=source_id,
        name="cam",
        road="M-601",
        province="MADRID",
        direction="positive",
        status="unknown",
        geometry=GeoJSONGeometry(type="Point", coordinates=[-4.0, 40.7]),
        source=SourceRef(name="DGT (NAP DATEX2 v3.7 cameras)", kind="official"),
        observedAt=now,
        lastUpdateAt=now,
        imageUrl=image_url,
        freshness="live",
        raw={},
    )


class _FakeStreamResponse:
    def __init__(self, status_code: int, headers: dict[str, str], chunks: list[bytes], consumed: dict[str, int], *, fail_after: int | None = None):
        self.status_code = status_code
        self.headers = headers
        self._chunks = chunks
        self._consumed = consumed
        self._fail_after = fail_after
        self.closed = False
        self.requested_chunk_sizes: list[int] = []

    def iter_bytes(self, chunk_size: int = 256):
        self.requested_chunk_sizes.append(chunk_size)
        emitted = 0
        for i, chunk in enumerate(self._chunks):
            if self._fail_after is not None and i >= self._fail_after:
                raise httpx.ReadTimeout("timeout during read")
            # Respect requested chunk_size (split if needed) to model stream delivery.
            pos = 0
            while pos < len(chunk):
                part = chunk[pos : pos + chunk_size]
                pos += len(part)
                self._consumed["chunks"] += 1
                self._consumed["bytes"] += len(part)
                emitted += 1
                yield part
        if self._fail_after is not None and emitted == 0:
            raise httpx.ReadTimeout("timeout during read")

    def close(self) -> None:
        self.closed = True


def _install_stream_mock(monkeypatch, *, head_response: httpx.Response, stream_response: _FakeStreamResponse):
    real_client = httpx.Client

    class _Client:
        def __init__(self, *a, **k):
            k.pop("transport", None)
            self._c = real_client(transport=httpx.MockTransport(lambda req: head_response), **{**k, "follow_redirects": False})
            self.last_stream_response = stream_response

        def __enter__(self):
            self._c.__enter__()
            return self

        def __exit__(self, *a):
            return self._c.__exit__(*a)

        def request(self, method, url, **kw):
            return self._c.request(method, url, **kw)

        @contextmanager
        def stream(self, method, url, **kw):
            # No real HTTP call; return controlled response.
            assert method == "GET"
            try:
                yield stream_response
            finally:
                stream_response.close()

    monkeypatch.setattr(httpx, "Client", _Client)
    return _Client


def test_allowlist_accepts_only_dgt_https():
    assert is_allowed_dgt_image_url("https://etraffic.dgt.es/camarasEtraffic/161041.jpg")
    assert not is_allowed_dgt_image_url("http://etraffic.dgt.es/camarasEtraffic/161041.jpg")
    assert not is_allowed_dgt_image_url("https://example.com/camarasEtraffic/161041.jpg")
    assert not is_allowed_dgt_image_url("https://user@etraffic.dgt.es/camarasEtraffic/161041.jpg")
    assert not is_allowed_dgt_image_url("https://etraffic.dgt.es:8443/camarasEtraffic/161041.jpg")
    assert not is_allowed_dgt_image_url(None)


def test_classify_probe():
    assert classify_probe(200, "image/jpeg") == "available"
    assert classify_probe(200, "text/html") == "unavailable"
    assert classify_probe(404, "image/jpeg") == "unavailable"
    assert classify_probe(None, None, error="Timeout") == "unavailable"


def test_probe_head_success_and_persists_result(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(200, headers={"content-type": "image/jpeg", "content-length": "123", "last-modified": "Mon, 21 Dec 2026 11:56:43 GMT"})
    # stream should never be used
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(206, {"content-type": "image/jpeg"}, [b"\xff\xd8\xff"], consumed)
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0)
    out = svc.run_once()

    assert out["checked"] == 1
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check is not None
    assert check.status == "available"
    assert check.checkMethod == "head"
    assert check.httpStatus == 200
    assert check.contentType == "image/jpeg"
    assert check.errorCode is None
    assert consumed["bytes"] == 0


def test_probe_redirect_is_not_available_and_not_followed(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(302, headers={"location": "https://evil.example/img.jpg"})
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(206, {}, [b"x" * 100], consumed)
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0)
    svc.run_once()

    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check is not None
    assert check.status == "unavailable"
    assert check.errorCode == "redirect"
    assert consumed["bytes"] == 0


def test_probe_range_fallback_206_valid_jpeg_signature_consumes_only_prefix(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    # More bytes are available, but service must stop after 3-byte JPEG signature.
    stream_resp = _FakeStreamResponse(
        206,
        {"content-type": "image/jpeg", "content-range": "bytes 0-2/999999", "content-length": "999999"},
        [b"\xff\xd8\xff" + b"X" * 1021, b"Y" * 4096, b"Z" * 4096],
        consumed,
    )
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, max_bytes=4096)
    out = svc.run_once()

    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert out["checked"] == 1
    assert check is not None
    assert check.status == "available"
    assert check.checkMethod == "range_get"
    assert check.httpStatus == 206
    assert check.errorCode is None
    # Service requested minimal chunk size and processed only 3 bytes.
    assert stream_resp.requested_chunk_sizes == [3]
    assert svc.last_probe_bytes_read == 3
    assert consumed["chunks"] == 1
    assert consumed["bytes"] == 3
    assert stream_resp.closed is True


def test_probe_range_fallback_200_ignored_range_does_not_consume_body(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(
        200,
        {"content-type": "image/jpeg", "content-length": "999999"},
        [b"\xff\xd8\xff" + b"A" * 4096] * 100,
        consumed,
    )
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, max_bytes=4096)
    svc.run_once()

    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check is not None
    assert check.status == "unavailable"
    assert check.checkMethod == "range_get"
    assert check.httpStatus == 200
    assert check.errorCode == "range_not_honored"
    assert consumed["chunks"] == 0
    assert consumed["bytes"] == 0
    assert stream_resp.closed is True


def test_probe_range_fallback_206_invalid_signature(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(206, {"content-type": "image/jpeg", "content-range": "bytes 0-2/100"}, [b"GIF89a"], consumed)
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "unavailable"
    assert check.errorCode == "invalid_signature"


def test_probe_range_fallback_206_missing_content_range(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(206, {"content-type": "image/jpeg"}, [b"\xff\xd8\xff"], consumed)
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "unavailable"
    assert check.errorCode == "invalid_content_range"
    assert consumed["bytes"] == 0


def test_probe_range_fallback_206_invalid_content_type(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(206, {"content-type": "text/html", "content-range": "bytes 0-2/100"}, [b"\xff\xd8\xff"], consumed)
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "unavailable"
    assert check.errorCode == "invalid_content_type"


def test_probe_range_fallback_respects_max_bytes_consumed(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    # No JPEG signature; service reads only what's needed to decide (3 bytes for signature) and stops.
    stream_resp = _FakeStreamResponse(
        206,
        {"content-type": "image/jpeg", "content-range": "bytes 0-2/999999"},
        [b"a"] * 20,  # 20 one-byte chunks available
        consumed,
    )
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, max_bytes=5)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "unavailable"
    assert check.errorCode == "invalid_signature"
    # App consumed only 3 bytes (enough to evaluate JPEG signature), never the full body.
    assert svc.last_probe_bytes_read == 3
    assert consumed["chunks"] == 3
    assert stream_resp.closed is True


def test_probe_range_fallback_rejects_when_max_bytes_too_small(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(
        206,
        {"content-type": "image/jpeg", "content-range": "bytes 0-2/999999"},
        [b"\xff\xd8\xff", b"X" * 100],
        consumed,
    )
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, max_bytes=2)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "unavailable"
    assert check.errorCode == "max_bytes_too_small"
    assert svc.last_probe_bytes_read == 0
    assert consumed["bytes"] == 0
    assert consumed["chunks"] == 0
    assert stream_resp.closed is True


def test_probe_skips_non_allowlisted_url(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041", image_url="https://evil.example/x.jpg")])

    called = {"n": 0}

    class _Client:
        def __init__(self, *a, **k):
            called["n"] += 1
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def request(self, *a, **k):
            called["n"] += 100
            raise AssertionError("should not be called")
        @contextmanager
        def stream(self, *a, **k):
            called["n"] += 100
            raise AssertionError("should not be called")
            yield

    monkeypatch.setattr(httpx, "Client", _Client)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0)
    svc.run_once()

    assert called["n"] == 1  # client constructed but no request made
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check is not None
    assert check.status == "unavailable"
    assert check.errorCode == "url_not_allowed"


def test_probe_range_fallback_timeout_during_read(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(
        206,
        {"content-type": "image/jpeg", "content-range": "bytes 0-2/100"},
        [b"\xff"],
        consumed,
        fail_after=0,
    )
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "unavailable"
    assert check.checkMethod == "range_get"
    assert check.errorCode == "ReadTimeout"


def test_probe_range_fallback_empty_body_invalid_signature(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(206, {"content-type": "image/jpeg", "content-range": "bytes 0-2/100"}, [], consumed)
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "unavailable"
    assert check.errorCode == "invalid_signature"


def test_distributed_lock_prevents_concurrent_run(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(200, headers={"content-type": "image/jpeg"})
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(206, {}, [], consumed)
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    class _Lock:
        def __init__(self): self.acquired = 0
        def acquire(self, *, owner: str, ttl_seconds: int) -> bool:
            self.acquired += 1
            return False
        def release(self, *, owner: str) -> None:
            raise AssertionError("should not release")

    lock = _Lock()
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, execution_lock=lock)
    out = svc.run_once()
    assert out["reason_already_running"] == 1
    assert out["checked"] == 0
    assert check_repo.get_by_camera_id("dgtcam:161041") is None


def test_mongo_probe_execution_lock_acquire_release_and_ttl(monkeypatch):
    from mongomock import MongoClient
    from nomecontroles_api.repositories.mongo import MongoProbeExecutionLock

    db = MongoClient().db
    lock = MongoProbeExecutionLock(db, name="camera_image_probe")
    lock.ensure_indexes()

    assert lock.acquire(owner="a", ttl_seconds=60) is True
    # same owner can refresh
    assert lock.acquire(owner="a", ttl_seconds=60) is True
    # different owner blocked while lease active
    assert lock.acquire(owner="b", ttl_seconds=60) is False

    lock.release(owner="a")
    assert lock.acquire(owner="b", ttl_seconds=60) is True


def test_probe_range_fallback_rejects_content_range_not_matching_requested(monkeypatch):
    cases = [
        "bytes 0-999999/1000000",
        "bytes 0-1/100",
        "bytes 1-3/100",
        "bytes 0-2/*",
        "bytes 0-2/2",
        "bytes 0-2/abc",
        "garbage",
    ]
    for content_range in cases:
        camera_repo = InMemoryCameraRepository()
        check_repo = InMemoryCameraImageCheckRepository()
        camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

        head = httpx.Response(405)
        consumed = {"chunks": 0, "bytes": 0}
        stream_resp = _FakeStreamResponse(
            206,
            {"content-type": "image/jpeg", "content-range": content_range},
            [b"\xff\xd8\xff"],
            consumed,
        )

        class _Client:
            def __init__(self, *a, **k):
                pass
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def request(self, method, url, **kw):
                return head
            @contextmanager
            def stream(self, method, url, **kw):
                try:
                    yield stream_resp
                finally:
                    stream_resp.close()

        monkeypatch.setattr(httpx, "Client", _Client)
        svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0)
        svc.run_once()
        check = check_repo.get_by_camera_id("dgtcam:161041")
        assert check.status == "unavailable", content_range
        assert check.errorCode == "invalid_content_range", content_range
        assert consumed["bytes"] == 0, content_range


def test_probe_range_fallback_max_bytes_3_reads_only_signature(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(
        206,
        {"content-type": "image/jpeg", "content-range": "bytes 0-2/999999"},
        [b"\xff\xd8\xff", b"MORE"],
        consumed,
    )
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, max_bytes=3)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "available"
    assert svc.last_probe_bytes_read == 3
    assert consumed["bytes"] == 3
    assert consumed["chunks"] == 1
    assert stream_resp.closed is True


def test_probe_range_fallback_invalid_signature_reads_minimal_and_closes(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(
        206,
        {"content-type": "image/jpeg", "content-range": "bytes 0-2/999999"},
        [b"GIF89a", b"MORE"],
        consumed,
    )
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, max_bytes=4096)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "unavailable"
    assert check.errorCode == "invalid_signature"
    assert svc.last_probe_bytes_read == 3
    assert consumed["bytes"] == 3
    assert stream_resp.closed is True


def test_probe_lease_ttl_accounts_for_head_and_range_fallback(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    source_ids = [str(i) for i in range(10)]
    for sid in source_ids:
        camera_repo.upsert_cameras("dgt_cameras_v37", [_cam(sid)])

    head = httpx.Response(405)
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(206, {"content-type": "image/jpeg", "content-range": "bytes 0-2/100"}, [b"\xff\xd8\xff"], consumed)
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    captured: dict[str, object] = {}

    class _Lock:
        def acquire(self, *, owner: str, ttl_seconds: int) -> bool:
            captured["owner"] = owner
            captured["ttl_seconds"] = ttl_seconds
            return True
        def release(self, *, owner: str) -> None:
            captured["released_owner"] = owner

    svc = CameraImageProbeService(
        camera_repo=camera_repo,
        check_repo=check_repo,
        source_ids=source_ids,
        pause_ms=500,
        timeout_seconds=8.0,
        execution_lock=_Lock(),
    )
    svc.run_once()

    ttl = int(captured["ttl_seconds"])
    # per camera worst case: 2*timeouts (HEAD+Range) + pause + overhead = 21.5s
    # 10 cameras => 215 + 30 margin = 245s (minimum 120s)
    assert ttl == 245
    assert captured["released_owner"] == captured["owner"]


def _install_d3a_get_mock(monkeypatch, *, response: _FakeStreamResponse):
    real_client = httpx.Client

    class _Client:
        def __init__(self, *a, **k):
            self._k = k

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def request(self, method, url, **kw):
            raise AssertionError(f"unexpected request: {method}")

        @contextmanager
        def stream(self, method, url, **kw):
            assert method == "GET"
            try:
                yield response
            finally:
                response.close()

    monkeypatch.setattr(httpx, "Client", _Client)


def test_d3a_first_fingerprint_and_same_hash_increments(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    body = b"\xff\xd8\xff" + b"JPEGDATA123" + b"\xff\xd9"
    consumed = {"chunks": 0, "bytes": 0}
    resp = _FakeStreamResponse(200, {"content-type": "image/jpeg", "content-length": str(len(body))}, [body], consumed)
    _install_d3a_get_mock(monkeypatch, response=resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=256*1024)
    out = svc.run_once()
    assert out["checked"] == 1
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check is not None
    assert check.status == "available"  # D2 availability
    assert check.contentSha256 is not None
    assert check.contentBytes == len(body)
    assert check.consecutiveSameContentCount == 1
    assert check.lastDifferentContentAt is None
    assert check.contentErrorCode is None

    # same content again
    consumed2 = {"chunks": 0, "bytes": 0}
    resp2 = _FakeStreamResponse(200, {"content-type": "image/jpeg", "content-length": str(len(body))}, [body], consumed2)
    _install_d3a_get_mock(monkeypatch, response=resp2)
    svc.run_once()
    check2 = check_repo.get_by_camera_id("dgtcam:161041")
    assert check2.contentSha256 == check.contentSha256
    assert check2.consecutiveSameContentCount == 2
    assert check2.lastDifferentContentAt is None


def test_d3a_different_hash_resets_counter(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    body1 = b"\xff\xd8\xff" + b"A" + b"\xff\xd9"
    body2 = b"\xff\xd8\xff" + b"B" + b"\xff\xd9"

    for body in (body1, body2):
        consumed = {"chunks": 0, "bytes": 0}
        resp = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [body], consumed)
        _install_d3a_get_mock(monkeypatch, response=resp)
        svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=256*1024)
        svc.run_once()

    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.consecutiveSameContentCount == 1
    assert check.lastDifferentContentAt is not None
    assert check.contentSha256 is not None


def test_d3a_too_large_keeps_d2_available_and_preserves_previous_fingerprint(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    # first: valid small image
    body = b"\xff\xd8\xff" + b"SMALL" + b"\xff\xd9"
    resp1 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [body], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp1)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=256*1024)
    svc.run_once()
    before = check_repo.get_by_camera_id("dgtcam:161041")

    # second: too large by content-length (D2 should remain available, D3a too_large)
    big = b"\xff\xd8\xff" + (b"X" * 400)
    resp2 = _FakeStreamResponse(200, {"content-type": "image/jpeg", "content-length": str(len(big))}, [big], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp2)
    svc2 = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=10)
    svc2.run_once()
    after = check_repo.get_by_camera_id("dgtcam:161041")

    assert after.status == "available"  # D2 still available
    assert after.contentErrorCode == "content_too_large"
    assert after.contentSha256 == before.contentSha256
    assert after.consecutiveSameContentCount == before.consecutiveSameContentCount
    assert after.lastDifferentContentAt == before.lastDifferentContentAt


def test_d3a_http_error_does_not_erase_previous_fingerprint(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    body = b"\xff\xd8\xff" + b"SMALL" + b"\xff\xd9"
    resp1 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [body], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp1)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=256*1024)
    svc.run_once()
    before = check_repo.get_by_camera_id("dgtcam:161041")

    # now 404
    resp2 = _FakeStreamResponse(404, {"content-type": "text/html"}, [b"nope"], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp2)
    svc2 = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=256*1024)
    svc2.run_once()
    after = check_repo.get_by_camera_id("dgtcam:161041")

    assert after.status == "unavailable"  # D2 unavailable
    assert after.contentErrorCode == "not_available"
    assert after.contentSha256 == before.contentSha256
    assert after.consecutiveSameContentCount == before.consecutiveSameContentCount


def test_d3a_disabled_keeps_d2_behavior(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    head = httpx.Response(200, headers={"content-type": "image/jpeg"})
    consumed = {"chunks": 0, "bytes": 0}
    stream_resp = _FakeStreamResponse(206, {}, [b"x" * 100], consumed)
    _install_stream_mock(monkeypatch, head_response=head, stream_response=stream_resp)

    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=False)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "available"
    assert check.checkMethod == "head"
    assert check.contentSha256 is None
    assert check.consecutiveSameContentCount is None


def test_d3a_too_large_without_content_length_aborts_and_keeps_d2_available(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])

    # no content-length; body larger than cap
    big = b"\xff\xd8\xff" + (b"X" * 5000)
    resp = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [big], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=100)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "available"
    assert check.contentErrorCode == "content_too_large"
    assert check.contentSha256 is None


def test_d3a_html_200_makes_d2_unavailable_and_d3a_not_calculable(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    resp = _FakeStreamResponse(200, {"content-type": "text/html"}, [b"<html>oops</html>"], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "unavailable"
    assert check.errorCode == "invalid_content_type"
    assert check.contentSha256 is None
    assert check.contentErrorCode == "not_available"


def test_d3a_complete_jpeg_without_content_length_but_valid_eoi_is_accepted(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    body = b"\xff\xd8\xff" + b"PAYLOAD" + b"\xff\xd9"
    resp = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [body], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True)
    svc.run_once()
    check = check_repo.get_by_camera_id("dgtcam:161041")
    assert check.status == "available"
    assert check.contentSha256 is not None
    assert check.contentErrorCode is None


def test_d3a_truncated_jpeg_without_content_length_is_rejected_and_preserves_previous(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    good = b"\xff\xd8\xff" + b"GOOD" + b"\xff\xd9"
    resp1 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [good], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp1)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True)
    svc.run_once()
    before = check_repo.get_by_camera_id("dgtcam:161041")

    truncated = b"\xff\xd8\xff" + b"TRUNCATED_NO_EOI"
    resp2 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [truncated], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp2)
    svc.run_once()
    after = check_repo.get_by_camera_id("dgtcam:161041")
    assert after.status == "unavailable"
    assert after.errorCode == "incomplete_body"
    assert after.contentErrorCode == "not_available"
    assert after.contentSha256 == before.contentSha256
    assert after.consecutiveSameContentCount == before.consecutiveSameContentCount


def test_d3a_content_length_mismatch_is_rejected_and_preserves_previous(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    good = b"\xff\xd8\xff" + b"GOOD" + b"\xff\xd9"
    resp1 = _FakeStreamResponse(200, {"content-type": "image/jpeg", "content-length": str(len(good))}, [good], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp1)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True)
    svc.run_once()
    before = check_repo.get_by_camera_id("dgtcam:161041")

    truncated = b"\xff\xd8\xff" + b"PARTIAL" + b"\xff\xd9"
    resp2 = _FakeStreamResponse(200, {"content-type": "image/jpeg", "content-length": str(len(truncated) + 100)}, [truncated], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp2)
    svc.run_once()
    after = check_repo.get_by_camera_id("dgtcam:161041")
    assert after.status == "unavailable"
    assert after.errorCode == "incomplete_body"
    assert after.contentSha256 == before.contentSha256
    assert after.consecutiveSameContentCount == before.consecutiveSameContentCount


def test_d3a_content_length_over_cap_does_not_iterate_body(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    # seed previous fingerprint
    good = b"\xff\xd8\xff" + b"GOOD" + b"\xff\xd9"
    resp1 = _FakeStreamResponse(200, {"content-type": "image/jpeg", "content-length": str(len(good))}, [good], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp1)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=1024)
    svc.run_once()
    before = check_repo.get_by_camera_id("dgtcam:161041")

    consumed = {"chunks": 0, "bytes": 0}

    class _NoIterResponse(_FakeStreamResponse):
        def iter_bytes(self, chunk_size: int = 256):
            raise AssertionError("body must not be iterated when content-length exceeds cap")
            yield b""  # pragma: no cover

    resp2 = _NoIterResponse(200, {"content-type": "image/jpeg", "content-length": "999999"}, [b"SHOULD_NOT_BE_READ"], consumed)
    _install_d3a_get_mock(monkeypatch, response=resp2)
    svc2 = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=100)
    svc2.run_once()
    after = check_repo.get_by_camera_id("dgtcam:161041")
    assert after.status == "available"  # D2 availability remains
    assert after.contentErrorCode == "content_too_large"
    assert after.contentSha256 == before.contentSha256
    assert consumed["chunks"] == 0
    assert consumed["bytes"] == 0
    assert resp2.closed is True


def test_d3a_redirect_preserves_previous_fingerprint_and_marks_unavailable(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    good = b"\xff\xd8\xff" + b"GOOD" + b"\xff\xd9"
    resp1 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [good], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp1)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True)
    svc.run_once()
    before = check_repo.get_by_camera_id("dgtcam:161041")

    consumed = {"chunks": 0, "bytes": 0}
    resp2 = _FakeStreamResponse(302, {"location": "https://evil.example/x.jpg"}, [b"ignored"], consumed)
    _install_d3a_get_mock(monkeypatch, response=resp2)
    svc.run_once()
    after = check_repo.get_by_camera_id("dgtcam:161041")
    assert after.status == "unavailable"
    assert after.errorCode == "redirect"
    assert after.contentErrorCode == "not_available"
    assert after.contentSha256 == before.contentSha256
    assert consumed["bytes"] == 0
    assert resp2.closed is True


def test_d3a_timeout_during_stream_preserves_previous_fingerprint(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    good = b"\xff\xd8\xff" + b"GOOD" + b"\xff\xd9"
    resp1 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [good], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp1)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True)
    svc.run_once()
    before = check_repo.get_by_camera_id("dgtcam:161041")

    consumed = {"chunks": 0, "bytes": 0}
    resp2 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [b"\xff\xd8\xff"], consumed, fail_after=0)
    _install_d3a_get_mock(monkeypatch, response=resp2)
    svc.run_once()
    after = check_repo.get_by_camera_id("dgtcam:161041")
    assert after.status == "unavailable"
    assert after.errorCode == "ReadTimeout"
    assert after.contentErrorCode == "not_available"
    assert after.contentSha256 == before.contentSha256
    assert resp2.closed is True


def test_d3a_read_error_during_iteration_preserves_previous_fingerprint(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    good = b"\xff\xd8\xff" + b"GOOD" + b"\xff\xd9"
    resp1 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [good], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp1)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True)
    svc.run_once()
    before = check_repo.get_by_camera_id("dgtcam:161041")

    class _ErrResponse(_FakeStreamResponse):
        def iter_bytes(self, chunk_size: int = 256):
            self.requested_chunk_sizes.append(chunk_size)
            yield b"\xff\xd8\xff"
            raise httpx.ReadError("boom")

    consumed = {"chunks": 0, "bytes": 0}
    resp2 = _ErrResponse(200, {"content-type": "image/jpeg"}, [], consumed)
    _install_d3a_get_mock(monkeypatch, response=resp2)
    svc.run_once()
    after = check_repo.get_by_camera_id("dgtcam:161041")
    assert after.status == "unavailable"
    assert after.errorCode == "ReadError"
    assert after.contentErrorCode == "not_available"
    assert after.contentSha256 == before.contentSha256
    assert resp2.closed is True


def test_d3a_first_chunk_over_cap_with_valid_jpeg_signature_keeps_d2_available(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    good = b"\xff\xd8\xff" + b"GOOD" + b"\xff\xd9"
    resp1 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [good], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp1)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=1024)
    svc.run_once()
    before = check_repo.get_by_camera_id("dgtcam:161041")

    # first chunk is already over cap but starts with valid JPEG SOI
    over_cap = b"\xff\xd8\xff" + (b"X" * 200)
    consumed = {"chunks": 0, "bytes": 0}
    resp2 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [over_cap], consumed)
    _install_d3a_get_mock(monkeypatch, response=resp2)
    svc2 = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=10)
    svc2.run_once()
    after = check_repo.get_by_camera_id("dgtcam:161041")
    assert after.status == "available"
    assert after.contentErrorCode == "content_too_large"
    assert after.contentSha256 == before.contentSha256
    assert after.consecutiveSameContentCount == before.consecutiveSameContentCount


def test_d3a_first_chunk_over_cap_with_invalid_signature_marks_unavailable(monkeypatch):
    camera_repo = InMemoryCameraRepository()
    check_repo = InMemoryCameraImageCheckRepository()
    camera_repo.upsert_cameras("dgt_cameras_v37", [_cam("161041")])
    good = b"\xff\xd8\xff" + b"GOOD" + b"\xff\xd9"
    resp1 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [good], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp1)
    svc = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=1024)
    svc.run_once()
    before = check_repo.get_by_camera_id("dgtcam:161041")

    over_cap_bad = b"<html>not an image but long" + (b"X" * 200)
    resp2 = _FakeStreamResponse(200, {"content-type": "image/jpeg"}, [over_cap_bad], {"chunks": 0, "bytes": 0})
    _install_d3a_get_mock(monkeypatch, response=resp2)
    svc2 = CameraImageProbeService(camera_repo=camera_repo, check_repo=check_repo, source_ids=["161041"], pause_ms=0, fingerprint_enabled=True, fingerprint_max_bytes=10)
    svc2.run_once()
    after = check_repo.get_by_camera_id("dgtcam:161041")
    assert after.status == "unavailable"
    assert after.errorCode == "invalid_signature"
    assert after.contentErrorCode == "not_available"
    assert after.contentSha256 == before.contentSha256
    assert after.consecutiveSameContentCount == before.consecutiveSameContentCount
