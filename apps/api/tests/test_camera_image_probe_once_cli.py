from __future__ import annotations

import json

from nomecontroles_api import camera_image_probe as cli
from nomecontroles_api.core.config import settings


class _FakeProbe:
    def __init__(self, result=None, exc: Exception | None = None):
        self.result = result or {"checked": 0, "skipped": 0, "errors": 0}
        self.exc = exc
        self.run_once_calls = 0
        self.run_periodic_calls = 0

    def run_once(self):
        self.run_once_calls += 1
        if self.exc:
            raise self.exc
        return self.result

    async def run_periodic(self, interval_seconds: int, stop_event=None):  # pragma: no cover
        self.run_periodic_calls += 1
        raise AssertionError("run_periodic must not be started")


class _FakeServices:
    def __init__(self, probe=None, mongo_client=None):
        self.camera_image_probe = probe
        self.mongo_client = mongo_client


class _FakeMongoClient:
    def __init__(self):
        self.closed = 0

    def close(self):
        self.closed += 1


def _set_flags(monkeypatch, *, probe_enabled: bool, fingerprint_enabled: bool = False):
    monkeypatch.setattr(settings, "dgt_camera_image_probe_enabled", probe_enabled)
    monkeypatch.setattr(settings, "dgt_camera_image_fingerprint_enabled", fingerprint_enabled)


def test_once_runs_single_probe_and_closes_mongo(monkeypatch, capsys):
    _set_flags(monkeypatch, probe_enabled=True, fingerprint_enabled=False)
    probe = _FakeProbe(result={"checked": 12, "skipped": 0, "errors": 0})
    mongo = _FakeMongoClient()
    services = _FakeServices(probe=probe, mongo_client=mongo)

    def fake_build_probe_runtime(_settings):
        return services

    monkeypatch.setattr(cli, "build_camera_image_probe_services", fake_build_probe_runtime)
    monkeypatch.setattr(cli, "create_app", lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("FastAPI must not be initialized")), raising=False)

    code = cli.main(["--once"])
    out = json.loads(capsys.readouterr().out.strip())

    assert code == 0
    assert out["checked"] == 12
    assert probe.run_once_calls == 1
    assert probe.run_periodic_calls == 0
    assert mongo.closed == 1


def test_once_disabled_flag_skips_without_building_services(monkeypatch, capsys):
    _set_flags(monkeypatch, probe_enabled=False, fingerprint_enabled=False)

    def fake_build_probe_runtime(_settings):
        raise AssertionError("probe runtime builder must not be called when probe is disabled")

    monkeypatch.setattr(cli, "build_camera_image_probe_services", fake_build_probe_runtime)

    code = cli.main(["--once"])
    out = json.loads(capsys.readouterr().out.strip())

    assert code == 0
    assert out["skipped"] == "disabled"


def test_once_d3a_enabled_is_config_error(monkeypatch, capsys):
    _set_flags(monkeypatch, probe_enabled=True, fingerprint_enabled=True)

    def fake_build_probe_runtime(_settings):
        raise AssertionError("probe runtime builder must not be called when D3a is enabled")

    monkeypatch.setattr(cli, "build_camera_image_probe_services", fake_build_probe_runtime)

    code = cli.main(["--once"])
    out = json.loads(capsys.readouterr().out.strip())

    assert code == 2
    assert out["error"] == "config_error"


def test_once_lock_busy_returns_controlled_skip(monkeypatch, capsys):
    _set_flags(monkeypatch, probe_enabled=True, fingerprint_enabled=False)
    probe = _FakeProbe(result={"checked": 0, "skipped": 0, "reason_already_running": 1})
    mongo = _FakeMongoClient()
    monkeypatch.setattr(cli, "build_camera_image_probe_services", lambda _settings: _FakeServices(probe=probe, mongo_client=mongo))

    code = cli.main(["--once"])
    out = json.loads(capsys.readouterr().out.strip())

    assert code == 0
    assert out["reason_already_running"] == 1
    assert mongo.closed == 1


def test_once_build_services_error_returns_nonzero_and_closes_nothing(monkeypatch, capsys):
    _set_flags(monkeypatch, probe_enabled=True, fingerprint_enabled=False)

    def fake_build_probe_runtime(_settings):
        raise RuntimeError("mongo down")

    monkeypatch.setattr(cli, "build_camera_image_probe_services", fake_build_probe_runtime)

    code = cli.main(["--once"])
    _ = capsys.readouterr()
    assert code == 1


def test_once_run_error_returns_nonzero_and_closes_mongo(monkeypatch, capsys):
    _set_flags(monkeypatch, probe_enabled=True, fingerprint_enabled=False)
    probe = _FakeProbe(exc=RuntimeError("boom"))
    mongo = _FakeMongoClient()
    monkeypatch.setattr(cli, "build_camera_image_probe_services", lambda _settings: _FakeServices(probe=probe, mongo_client=mongo))

    code = cli.main(["--once"])
    _ = capsys.readouterr()
    assert code == 1
    assert mongo.closed == 1


def test_once_requires_once_flag(monkeypatch, capsys):
    _set_flags(monkeypatch, probe_enabled=True, fingerprint_enabled=False)
    code = cli.main([])
    _ = capsys.readouterr()
    assert code == 2
