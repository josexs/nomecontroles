from __future__ import annotations

from contextlib import contextmanager

import httpx
import pytest

from nomecontroles_api.adapters.dgt_datex2 import DGTDatex2IncidentAdapter


class FakeStreamResponse:
    def __init__(self, *, status_code=200, headers=None, chunks=None, raise_for_status_exc=None, request=None):
        self.status_code = status_code
        self.headers = headers or {}
        self._chunks = list(chunks or [])
        self._raise_for_status_exc = raise_for_status_exc
        self.request = request or httpx.Request("GET", "https://example.test/feed.xml")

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
    adapter = DGTDatex2IncidentAdapter(url="https://example.test/feed.xml")
    _patch_stream(monkeypatch, FakeStreamResponse(status_code=500))
    with pytest.raises(httpx.HTTPStatusError):
        adapter.fetch_xml()


def test_fetch_timeout(monkeypatch):
    adapter = DGTDatex2IncidentAdapter(url="https://example.test/feed.xml")

    @contextmanager
    def fake_stream(self, method, url, **kwargs):
        raise httpx.ReadTimeout("timeout", request=httpx.Request("GET", url))
        yield  # pragma: no cover

    monkeypatch.setattr(httpx.Client, "stream", fake_stream)
    with pytest.raises(httpx.TimeoutException):
        adapter.fetch_xml()


def test_fetch_rejects_too_large_payload(monkeypatch):
    adapter = DGTDatex2IncidentAdapter(url="https://example.test/feed.xml", max_bytes=10)
    _patch_stream(monkeypatch, FakeStreamResponse(chunks=[b"01234567890"]))
    with pytest.raises(ValueError, match="too large|exceeds"):
        adapter.fetch_xml()


def test_fetch_streams_and_stops_before_accumulating_full_body(monkeypatch):
    adapter = DGTDatex2IncidentAdapter(url="https://example.test/feed.xml", max_bytes=8)
    consumed = []

    def chunks():
        consumed.append(1)
        yield b"1234"
        consumed.append(2)
        yield b"5678"  # reaches limit (8)
        consumed.append(3)
        yield b"9ABC"  # would exceed; must not be consumed/accumulated
        consumed.append(4)
        yield b"DEFG"

    class Resp(FakeStreamResponse):
        def iter_bytes(self, chunk_size=None):
            for chunk in chunks():
                yield chunk

    _patch_stream(monkeypatch, Resp())
    with pytest.raises(ValueError, match="exceeds"):
        adapter.fetch_xml()
    # It should stop after the chunk that exceeded the limit, not consume remaining chunks.
    assert consumed == [1, 2, 3]


def test_fetch_accepts_valid_xml_within_limit(monkeypatch):
    adapter = DGTDatex2IncidentAdapter(url="https://example.test/feed.xml", max_bytes=1024)
    payload = b"<d2:payload/>"
    _patch_stream(monkeypatch, FakeStreamResponse(chunks=[payload[:5], payload[5:]]))
    assert adapter.fetch_xml() == payload


def test_fetch_rejects_when_content_length_exceeds_limit(monkeypatch):
    adapter = DGTDatex2IncidentAdapter(url="https://example.test/feed.xml", max_bytes=10)
    consumed = []

    class Resp(FakeStreamResponse):
        def iter_bytes(self):
            consumed.append("read")
            yield b"small"

    _patch_stream(monkeypatch, Resp(status_code=200, headers={"content-length": "999"}))
    with pytest.raises(ValueError, match="too large"):
        adapter.fetch_xml()
    assert consumed == []  # should fail before reading body


def test_fetch_interrupted_stream(monkeypatch):
    adapter = DGTDatex2IncidentAdapter(url="https://example.test/feed.xml")

    def chunks():
        yield b"<d2:payload"
        raise httpx.ReadError("connection dropped", request=httpx.Request("GET", "https://example.test/feed.xml"))

    class Resp(FakeStreamResponse):
        def iter_bytes(self, chunk_size=None):
            for chunk in chunks():
                yield chunk

    _patch_stream(monkeypatch, Resp())
    with pytest.raises(httpx.ReadError):
        adapter.fetch_xml()
