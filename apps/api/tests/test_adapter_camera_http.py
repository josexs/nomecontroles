from __future__ import annotations

from contextlib import contextmanager

import httpx
import pytest

from nomecontroles_api.adapters.dgt_cameras import DGTCameraAdapter


class FakeStreamResponse:
    def __init__(self, *, status_code=200, headers=None, chunks=None, raise_for_status_exc=None, request=None):
        self.status_code = status_code
        self.headers = headers or {}
        self._chunks = list(chunks or [])
        self._raise_for_status_exc = raise_for_status_exc
        self.request = request or httpx.Request("GET", "https://example.test/camaras.xml")

    def raise_for_status(self):
        if self._raise_for_status_exc:
            raise self._raise_for_status_exc
        if self.status_code >= 400:
            raise httpx.HTTPStatusError(
                f"HTTP {self.status_code}",
                request=self.request,
                response=httpx.Response(self.status_code, request=self.request),
            )

    def iter_bytes(self, chunk_size=None):
        for chunk in self._chunks:
            if isinstance(chunk, Exception):
                raise chunk
            yield chunk


def _patch_stream(monkeypatch, response: FakeStreamResponse):
    @contextmanager
    def fake_stream(self, method, url, **kwargs):
        yield response

    monkeypatch.setattr(httpx.Client, "stream", fake_stream)


def test_fetch_http_error(monkeypatch):
    adapter = DGTCameraAdapter(url="https://example.test/camaras.xml")
    _patch_stream(monkeypatch, FakeStreamResponse(status_code=500))
    with pytest.raises(httpx.HTTPStatusError):
        adapter.fetch_xml()


def test_fetch_timeout(monkeypatch):
    adapter = DGTCameraAdapter(url="https://example.test/camaras.xml")

    @contextmanager
    def fake_stream(self, method, url, **kwargs):
        raise httpx.ReadTimeout("timeout", request=httpx.Request("GET", url))
        yield  # pragma: no cover

    monkeypatch.setattr(httpx.Client, "stream", fake_stream)
    with pytest.raises(httpx.TimeoutException):
        adapter.fetch_xml()


def test_fetch_rejects_too_large_payload(monkeypatch):
    adapter = DGTCameraAdapter(url="https://example.test/camaras.xml", max_bytes=10)
    _patch_stream(monkeypatch, FakeStreamResponse(chunks=[b"01234567890"]))
    with pytest.raises(ValueError, match="too large|exceeds"):
        adapter.fetch_xml()


def test_fetch_accepts_valid_xml_within_limit(monkeypatch):
    adapter = DGTCameraAdapter(url="https://example.test/camaras.xml", max_bytes=8192)
    payload = open("tests/fixtures/dgt_cameras_sample.xml", "rb").read()
    _patch_stream(monkeypatch, FakeStreamResponse(chunks=[payload[:100], payload[100:]]))
    assert adapter.fetch_xml() == payload


def test_fetch_interrupted_stream(monkeypatch):
    adapter = DGTCameraAdapter(url="https://example.test/camaras.xml")

    def chunks():
        yield b"<d2:payload"
        raise httpx.ReadError("connection dropped", request=httpx.Request("GET", "https://example.test/camaras.xml"))

    class Resp(FakeStreamResponse):
        def iter_bytes(self, chunk_size=None):
            for chunk in chunks():
                yield chunk

    _patch_stream(monkeypatch, Resp())
    with pytest.raises(httpx.ReadError):
        adapter.fetch_xml()
