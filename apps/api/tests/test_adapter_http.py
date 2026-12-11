from __future__ import annotations

import httpx
import pytest

from nomecontroles_api.adapters.dgt_datex2 import DGTDatex2IncidentAdapter


def test_fetch_http_error(monkeypatch):
    adapter = DGTDatex2IncidentAdapter(url="https://example.test/feed.xml")

    def fake_get(self, url):
        return httpx.Response(500, request=httpx.Request("GET", url), text="oops")

    monkeypatch.setattr(httpx.Client, "get", fake_get)
    with pytest.raises(httpx.HTTPStatusError):
        adapter.fetch_xml()


def test_fetch_timeout(monkeypatch):
    adapter = DGTDatex2IncidentAdapter(url="https://example.test/feed.xml")

    def fake_get(self, url):
        raise httpx.ReadTimeout("timeout", request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx.Client, "get", fake_get)
    with pytest.raises(httpx.TimeoutException):
        adapter.fetch_xml()


def test_fetch_rejects_too_large_payload(monkeypatch):
    adapter = DGTDatex2IncidentAdapter(url="https://example.test/feed.xml", max_bytes=10)

    def fake_get(self, url):
        return httpx.Response(200, request=httpx.Request("GET", url), content=b"01234567890")

    monkeypatch.setattr(httpx.Client, "get", fake_get)
    with pytest.raises(ValueError):
        adapter.fetch_xml()
