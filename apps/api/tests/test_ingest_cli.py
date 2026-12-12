from __future__ import annotations

import pytest

from nomecontroles_api import ingest


class DummyIngestion:
    def __init__(self):
        self.once_calls = 0
        self.periodic_calls = []
        self.cameras_once_calls = 0

    def run_dgt_incidents_once(self):
        self.once_calls += 1
        class S:
            def model_dump_json(self, indent=2):
                return '{"ok":true}'
        return S()

    def run_dgt_cameras_once(self):
        self.cameras_once_calls += 1
        class S:
            def model_dump_json(self, indent=2):
                return '{"ok":true}'
        return S()

    async def run_periodic(self, interval_seconds, stop_event=None):
        self.periodic_calls.append(interval_seconds)


def _patch_services(monkeypatch, dummy):
    from nomecontroles_api.api.app import Services

    services = Services(
        incident_repo=None,
        camera_repo=None,
        source_status_repo=None,
        ingestion=dummy,
        camera_ingestion=dummy,
        mongo_client=None,
    )
    monkeypatch.setattr(ingest, "build_services", lambda settings: services)
    monkeypatch.setattr(ingest, "setup_logging", lambda level: None)


def test_no_args_shows_help_and_does_not_ingest(monkeypatch, capsys):
    dummy = DummyIngestion()
    _patch_services(monkeypatch, dummy)

    rc = ingest.main([])
    out = capsys.readouterr().out

    assert rc == 2
    assert "usage:" in out.lower()
    assert dummy.once_calls == 0
    assert dummy.periodic_calls == []


def test_once_runs_single_ingestion(monkeypatch, capsys):
    dummy = DummyIngestion()
    _patch_services(monkeypatch, dummy)

    rc = ingest.main(["--once"])
    out = capsys.readouterr().out

    assert rc == 0
    assert dummy.once_calls == 1
    assert dummy.periodic_calls == []
    assert '"ok":true' in out


def test_loop_starts_periodic_ingestion(monkeypatch):
    dummy = DummyIngestion()
    _patch_services(monkeypatch, dummy)

    rc = ingest.main(["--loop", "--interval", "90"])

    assert rc == 0
    assert dummy.once_calls == 0
    assert dummy.periodic_calls == [90]


def test_once_and_loop_together_is_rejected(monkeypatch, capsys):
    dummy = DummyIngestion()
    _patch_services(monkeypatch, dummy)

    with pytest.raises(SystemExit) as exc:
        ingest.main(["--once", "--loop"])
    err = capsys.readouterr().err

    assert exc.value.code == 2
    assert "not allowed" in err.lower() or "mutually exclusive" in err.lower()
    assert dummy.once_calls == 0
    assert dummy.periodic_calls == []


def test_loop_rejects_non_positive_interval(monkeypatch, capsys):
    dummy = DummyIngestion()
    _patch_services(monkeypatch, dummy)

    with pytest.raises(SystemExit) as exc:
        ingest.main(["--loop", "--interval", "0"])
    err = capsys.readouterr().err

    assert exc.value.code == 2
    assert ">= 10" in err
    assert dummy.once_calls == 0
    assert dummy.periodic_calls == []


def test_loop_rejects_interval_below_minimum(monkeypatch, capsys):
    dummy = DummyIngestion()
    _patch_services(monkeypatch, dummy)

    with pytest.raises(SystemExit) as exc:
        ingest.main(["--loop", "--interval", "5"])
    err = capsys.readouterr().err

    assert exc.value.code == 2
    assert "minimum" in err.lower() or ">= 10" in err
    assert dummy.once_calls == 0
    assert dummy.periodic_calls == []


def test_cameras_once_runs_camera_ingestion(monkeypatch, capsys):
    dummy = DummyIngestion()
    _patch_services(monkeypatch, dummy)

    rc = ingest.main(["--once", "--cameras"])
    out = capsys.readouterr().out

    assert rc == 0
    assert dummy.cameras_once_calls == 1
    assert dummy.once_calls == 0
    assert dummy.periodic_calls == []
    assert '"ok":true' in out


def test_default_once_runs_incidents_not_cameras(monkeypatch, capsys):
    dummy = DummyIngestion()
    _patch_services(monkeypatch, dummy)

    rc = ingest.main(["--once"])
    capsys.readouterr()

    assert rc == 0
    assert dummy.once_calls == 1
    assert dummy.cameras_once_calls == 0
