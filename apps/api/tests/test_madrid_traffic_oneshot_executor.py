"""Tests mock (sin red) del ejecutor local de ingesta Madrid Traffic (Fase 25)."""
from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

_SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "madrid_traffic_oneshot_execute.py"
spec = importlib.util.spec_from_file_location("madrid_oneshot_executor", _SCRIPT)
mod = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(mod)


class FakeHttp:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []
        self.ingest_posts = 0

    def request(self, method, path, body=None, timeout=30.0):
        self.calls.append((method, path))
        if path == mod.INGEST_PATH and method == "POST":
            self.ingest_posts += 1
        item = self.responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


class FakeRender:
    def __init__(self, flags=None, deploy_status="live", commit=None, fail_trigger=False, fail_wait=False,
                 deploy_id="dep-old", next_deploy_id="dep-new", wait_deploy_status=None,
                 fail_get_deploy=False, get_deploy_status=None,
                 fail_wait_once=False, fail_trigger_once=False,
                 wait_commit=None):
        self.flags = flags or {
            "MADRID_TRAFFIC_ENABLED": "false",
            "MADRID_TRAFFIC_CRS_CONFIRMED": "false",
            "MADRID_TRAFFIC_POLL_INTERVAL_SECONDS": "0",
            "ADMIN_INGEST_ENABLED": "false",
        }
        self.deploy_status = deploy_status
        self.commit = commit if commit is not None else mod.EXPECTED_DEPLOY_COMMIT
        self.fail_trigger = fail_trigger
        self.fail_wait = fail_wait
        self.fail_wait_once = fail_wait_once
        self.fail_trigger_once = fail_trigger_once
        self.deploy_id = deploy_id
        self.next_deploy_id = next_deploy_id
        self._deploy_seq = 0
        self.wait_deploy_status = wait_deploy_status  # status que devuelve get_deploy durante wait_live
        self.fail_get_deploy = fail_get_deploy
        self.get_deploy_status = get_deploy_status
        self.wait_commit = wait_commit  # None, string, or list consumed per wait_live/get_deploy
        self.set_calls = []
        self.trigger_calls = 0
        self.wait_calls = []
        self.get_flags_calls = 0

    def get_flags(self):
        self.get_flags_calls += 1
        return dict(self.flags)

    def set_flags(self, values):
        self.set_calls.append(dict(values))
        if values.get("__fail__"):
            raise mod.ExecutorError("set_flags fail")
        self.flags.update({k: v for k, v in values.items() if k in mod.FLAG_KEYS})

    def latest_deploy(self):
        return {"id": self.deploy_id, "status": self.deploy_status, "commit": {"id": self.commit}}

    def _commit_for_wait(self):
        wc = self.wait_commit
        if isinstance(wc, list):
            return wc.pop(0) if wc else self.commit
        if wc is not None:
            return wc
        return self.commit

    def get_deploy(self, deploy_id):
        if self.fail_get_deploy:
            raise mod.ExecutorError("deploy not found")
        st = self.get_deploy_status or self.wait_deploy_status or "live"
        if isinstance(st, list):
            st = st.pop(0) if st else "live"
        commit = self._commit_for_wait()
        if isinstance(commit, dict):
            # allow injecting malformed commit object
            d = {"id": deploy_id, "status": st, "commit": commit}
            return d
        if commit is None:
            return {"id": deploy_id, "status": st}
        return {"id": deploy_id, "status": st, "commit": {"id": commit}}

    def trigger_deploy(self):
        self.trigger_calls += 1
        if self.fail_trigger:
            raise mod.ExecutorError("trigger fail")
        if self.fail_trigger_once and self.trigger_calls == 1:
            raise mod.ExecutorError("trigger fail")
        self._deploy_seq += 1
        # first trigger returns next_deploy_id, subsequent return distinct ids (for restore)
        if self._deploy_seq == 1:
            return self.next_deploy_id
        return f"{self.next_deploy_id}-restore-{self._deploy_seq-1}"

    def wait_live(self, deploy_id, timeout_s=600, sleep=lambda s: None):
        self.wait_calls.append(deploy_id)
        if self.fail_wait:
            raise mod.ExecutorError("timeout esperando LIVE")
        if self.fail_wait_once and len(self.wait_calls) == 1:
            raise mod.ExecutorError("timeout esperando LIVE")
        st = self.wait_deploy_status if self.wait_deploy_status is not None else self.get_deploy_status
        if isinstance(st, list):
            st = st.pop(0) if st else "live"
        if st in {"build_failed", "update_failed", "canceled", "deactivated", "pre_deploy_failed"}:
            # only fail for the activation deploy when configured as one-shot style via wait_deploy_status
            raise mod.ExecutorError(f"Deploy {deploy_id} terminó en estado {st!r}")
        if st and st != "live":
            raise mod.ExecutorError(f"Timeout esperando deploy LIVE {deploy_id}")
        commit = self._commit_for_wait()
        if isinstance(commit, dict):
            return {"id": deploy_id, "status": "live", "commit": commit}
        if commit is None:
            return {"id": deploy_id, "status": "live"}
        return {"id": deploy_id, "status": "live", "commit": {"id": commit}}


def _executor(http_responses, render=None, inputs=None, confirm="INGESTAR MADRID", tty=True):
    http = FakeHttp(http_responses)
    inputs = list(inputs or [])

    def fake_input(prompt=""):
        if "INGESTAR MADRID" in prompt:
            return confirm
        return inputs.pop(0)

    ex = mod.Executor(
        http,
        render or FakeRender(),
        input_fn=fake_input,
        getpass_fn=lambda prompt="": "pw-test",
        sleep=lambda s: None,
        isatty_fn=lambda: tty,
        wait_timeout_s=1,
    )
    return ex, http


def _preflight_responses():
    return [
        (200, {"data": {"status": "ok"}}),
        (200, {"data": [], "meta": {"total": 0}}),
        (200, {"data": {"sources": [{"sourceKey": k, "lastRunStatus": "ok"} for k in
                                     ("dgt_cameras_v37", "dgt_incidents_v37", "dgt_radars_v1", "mc30_cameras_tv")]}}),
    ]


def _activated_ex(http_extra, render=None, inputs=None, **kw):
    responses = _preflight_responses() + [(200, {})] + http_extra
    ex, http = _executor(responses, render=render, inputs=inputs or ["admin"], **kw)
    ex.preflight()
    ex.activate()
    return ex, http


def test_happy_path_single_post_and_restore():
    responses = _preflight_responses() + [
        (200, {}),
        (200, {"data": {"username": "u", "authenticated": True}}),
        (200, {"data": {"username": "u", "authenticated": True}}),
        (200, {"data": {"id": "run1", "sourceKey": "madrid_traffic_intensity", "status": "ok", "recordsProcessed": 4903}}),
        (200, {}),
    ]
    render = FakeRender()
    ex, http = _executor(responses, render=render, inputs=["admin"])
    ex.preflight()
    ex.activate()
    ex.login()
    assert ex.confirm_ingestion() is True
    run = ex.ingest_once()
    assert run["recordsProcessed"] == 4903
    ex.restore()
    assert http.ingest_posts == 1
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"


def test_login_incorrect_401_no_ingest():
    ex, http = _activated_ex([(401, {"error": {"code": "http_error", "message": "Invalid credentials"}})])
    with pytest.raises(mod.AuthFailed):
        ex.login()
    assert http.ingest_posts == 0


@pytest.mark.parametrize("code", [429, 503])
def test_login_rate_limit_and_unconfigured(code):
    ex, http = _activated_ex([(code, {"error": {"code": "x", "message": "m"}})])
    with pytest.raises(mod.AuthFailed):
        ex.login()
    assert http.ingest_posts == 0


def test_me_session_unauthorized_401():
    ex, http = _activated_ex([
        (200, {"data": {"username": "u", "authenticated": True}}),
        (401, {"error": {"code": "http_error", "message": "Authentication required"}}),
    ])
    with pytest.raises(mod.AuthFailed):
        ex.login()


def test_login_timeout():
    ex, http = _activated_ex([TimeoutError("t")])
    with pytest.raises(mod.AuthFailed):
        ex.login()
    assert http.ingest_posts == 0


def test_wrong_confirmation_zero_posts():
    ex, http = _activated_ex([(200, {}), (200, {})], confirm="nope")
    ex.login()
    assert ex.confirm_ingestion() is False
    assert http.ingest_posts == 0


def test_correct_confirmation_exactly_one_post_and_second_blocked():
    ex, http = _activated_ex([
        (200, {}), (200, {}),
        (200, {"data": {"id": "r", "sourceKey": "madrid_traffic_intensity", "status": "ok", "recordsProcessed": 4900}}),
    ])
    ex.login()
    assert ex.confirm_ingestion() is True
    ex.ingest_once()
    assert http.ingest_posts == 1
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_ingest_timeout_ambiguous_no_retry():
    ex, http = _activated_ex([(200, {}), (200, {}), TimeoutError("t")])
    ex.login()
    with pytest.raises(mod.AmbiguousIngest):
        ex.ingest_once()
    assert http.ingest_posts == 1
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_http200_with_run_status_error():
    ex, http = _activated_ex([
        (200, {}), (200, {}),
        (200, {"data": {"id": "r", "status": "error", "error": "validation_error"}}),
    ])
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_restore_correct():
    render = FakeRender()
    ex, http = _activated_ex([(200, {})], render=render)
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "true"
    ex.restore()
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"
    assert render.flags["MADRID_TRAFFIC_POLL_INTERVAL_SECONDS"] == "0"


def test_restore_deploy_failure_flags_already_safe():
    render = FakeRender()
    ex, http = _activated_ex([(200, {}), (200, {}), (200, {})], render=render)
    ex.login()
    render.fail_wait = True
    with pytest.raises(mod.ExecutorError):
        ex.restore()
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"


def test_preflight_rejects_wrong_deploy_commit():
    render = FakeRender(commit="49d3fc22762513bf440a0114cfc6de776a6ef419")
    ex, http = _executor(_preflight_responses(), render=render)
    with pytest.raises(mod.ExecutorError):
        ex.preflight()


def test_preflight_rejects_unexpected_flags():
    render = FakeRender(flags={
        "MADRID_TRAFFIC_ENABLED": "true",
        "MADRID_TRAFFIC_CRS_CONFIRMED": "false",
        "MADRID_TRAFFIC_POLL_INTERVAL_SECONDS": "0",
        "ADMIN_INGEST_ENABLED": "false",
    })
    ex, http = _executor(_preflight_responses(), render=render)
    with pytest.raises(mod.ExecutorError):
        ex.preflight()


def test_no_tty_aborts_before_any_call():
    ex, http = _executor([], tty=False)
    with pytest.raises(mod.ExecutorError):
        ex.require_tty()
    assert ex.run() == 2
    assert http.calls == []


def test_preflight_aborts_if_traffic_not_empty():
    ex, http = _executor([(200, {}), (200, {"meta": {"total": 5}})])
    with pytest.raises(mod.ExecutorError):
        ex.preflight()


# --- Fase 27: P0/P1 remediations ---------------------------------------

def test_wait_live_rejects_different_live_deploy_id():
    # get_deploy devuelve deactivated para el id esperado => wait_live debe rechazar.
    render = FakeRender(wait_deploy_status=["deactivated", "live"])
    # preflight(3) + restore health(1) (restore ocurre tras fallo de activación)
    ex, http = _executor(_preflight_responses() + [(200, {})], render=render, inputs=["admin"])
    rc = ex.run()
    assert rc == 1
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"
    assert http.ingest_posts == 0


def test_activate_partial_put_failure_restores_and_marks_activated():
    render = FakeRender()
    original_set = render.set_flags
    calls = {"n": 0}

    def flaky(values):
        calls["n"] += 1
        if calls["n"] == 3:  # falla en el 3er PUT (activar ya marcado)
            raise mod.ExecutorError("PUT fail")
        return original_set(values)

    render.set_flags = flaky
    # preflight(3) + restore health(1)
    ex, http = _executor(_preflight_responses() + [(200, {})], render=render, inputs=["admin"])
    rc = ex.run()
    assert rc == 1
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"
    assert render.flags["MADRID_TRAFFIC_POLL_INTERVAL_SECONDS"] == "0"
    assert any(c.get("MADRID_TRAFFIC_ENABLED") == "true" for c in render.set_calls)
    assert http.ingest_posts == 0


def test_activate_trigger_failure_restores():
    render = FakeRender(fail_trigger_once=True)
    # preflight(3) + restore health(1)
    ex, http = _executor(_preflight_responses() + [(200, {})], render=render, inputs=["admin"])
    rc = ex.run()
    assert rc == 1
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"
    assert render.flags["MADRID_TRAFFIC_POLL_INTERVAL_SECONDS"] == "0"
    assert http.ingest_posts == 0


def test_activate_wait_timeout_restores():
    render = FakeRender(fail_wait_once=True)
    # preflight(3) + restore health(1)
    ex, http = _executor(_preflight_responses() + [(200, {})], render=render, inputs=["admin"])
    rc = ex.run()
    assert rc == 1
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"


def test_activate_wait_canceled_restores():
    render = FakeRender(wait_deploy_status=["canceled", "live"])
    # preflight(3) + restore health(1)
    ex, http = _executor(_preflight_responses() + [(200, {})], render=render, inputs=["admin"])
    rc = ex.run()
    assert rc == 1
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"


def test_restore_verifies_flags_and_fails_if_mismatch():
    render = FakeRender()
    ex, http = _activated_ex([(200, {}), (200, {}), (200, {}), (500, {}), (500, {})], render=render)
    ex.login()
    real_get = render.get_flags

    def bad_flags():
        # tras restore los flags efectivos quedan inseguros
        return {
            "MADRID_TRAFFIC_ENABLED": "true",
            "MADRID_TRAFFIC_CRS_CONFIRMED": "true",
            "MADRID_TRAFFIC_POLL_INTERVAL_SECONDS": "0",
            "ADMIN_INGEST_ENABLED": "true",
        }

    render.get_flags = bad_flags
    with pytest.raises(mod.RestoreFailed):
        ex.restore()
    # se intentó escribir valores seguros dos veces
    assert sum(1 for c in render.set_calls if c.get("MADRID_TRAFFIC_ENABLED") == "false") >= 2


def test_restore_single_retry_then_success():
    render = FakeRender()
    ex, http = _activated_ex([(200, {}), (200, {}), (200, {}), (500, {}), (200, {})], render=render)
    ex.login()
    # primer health de restore falla, segundo pasa (get_flags devuelve flags seguros del fake)
    ex.restore()
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"


def test_restore_fails_definitively_after_two_attempts():
    render = FakeRender()
    # login(2) + restore attempt1 health(500) + restore attempt2 health(500)
    ex, http = _activated_ex([(200, {}), (200, {}), (500, {}), (500, {})], render=render)
    ex.login()
    with pytest.raises(mod.RestoreFailed):
        ex.restore()
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"


def test_restore_health_failure_raises():
    render = FakeRender()
    # login(2) + restore1 health(500) + restore2 health(500)
    ex, http = _activated_ex([(200, {}), (200, {}), (500, {}), (500, {})], render=render)
    ex.login()
    with pytest.raises(mod.RestoreFailed):
        ex.restore()
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"


def test_tocou_deploy_changed_before_activation_aborts_without_writing():
    render = FakeRender()
    ex, http = _executor(_preflight_responses(), render=render, inputs=["admin"])
    ex.preflight()
    render.deploy_id = "dep-other"  # cambio externo tras preflight
    with pytest.raises(mod.ExecutorError):
        ex.activate()
    assert render.set_calls == []
    assert render.trigger_calls == 0


def test_tocou_flags_changed_before_activation_aborts_without_writing():
    render = FakeRender()
    ex, http = _executor(_preflight_responses(), render=render, inputs=["admin"])
    ex.preflight()
    render.flags["ADMIN_INGEST_ENABLED"] = "true"  # cambio externo
    with pytest.raises(mod.ExecutorError):
        ex.activate()
    assert render.set_calls == []


def test_malformed_health_response_preflight():
    ex, http = _executor([(500, {"error": {"code": "x"}})], render=FakeRender())
    with pytest.raises(mod.ExecutorError):
        ex.preflight()


def test_malformed_ingest_response_missing_status():
    ex, http = _activated_ex([(200, {}), (200, {}), (200, {"data": {"id": "r"}})])
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_ingest_non_json_like_error_body_sanitized():
    ex, http = _activated_ex([(200, {}), (200, {}), (500, "not-json")])
    ex.login()
    with pytest.raises(mod.ExecutorError) as e:
        ex.ingest_once()
    assert "not-json" not in str(e.value)


def test_ctrl_c_during_activation_restores():
    render = FakeRender()
    calls = {"n": 0}
    real_wait = render.wait_live

    def boom_once(*a, **k):
        calls["n"] += 1
        if calls["n"] == 1:
            raise KeyboardInterrupt()
        return real_wait(*a, **k)

    render.wait_live = boom_once
    # preflight(3) + restore health(1)
    ex, http = _executor(_preflight_responses() + [(200, {})], render=render, inputs=["admin"])
    rc = ex.run()
    assert rc == 130
    assert any(call.get("MADRID_TRAFFIC_ENABLED") == "true" for call in render.set_calls)
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"


def test_unexpected_exception_after_activation_restores():
    render = FakeRender()
    # preflight(3) + post-activate health(1) + login lanza excepción inesperada + restore health(1)
    ex, http = _executor(_preflight_responses() + [(200, {}), RuntimeError("boom"), (200, {})], render=render, inputs=["admin"])
    rc = ex.run()
    assert rc == 1
    assert any(call.get("MADRID_TRAFFIC_ENABLED") == "true" for call in render.set_calls)
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"


def test_wait_live_rejects_terminal_status_for_requested_id():
    render = FakeRender(get_deploy_status="deactivated")
    with pytest.raises(mod.ExecutorError):
        render.wait_live("dep-expected")


def test_wait_live_rejects_live_of_wrong_id_not_possible_with_get_deploy_but_timeout_when_not_live():
    # get_deploy devuelve el id pedido pero en estado no-live hasta agotar tiempo (activación), luego live (restore)
    render = FakeRender(get_deploy_status=["build_in_progress", "live"])
    # preflight(3) + restore health(1)
    ex, http = _executor(_preflight_responses() + [(200, {})], render=render, inputs=["admin"])
    rc = ex.run()
    assert rc == 1
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"  # restore ejecutada


def test_ingest_non_ok_http_with_json_error_is_sanitized():
    ex, http = _activated_ex([(200, {}), (200, {}), (403, {"error": {"code": "http_error", "message": "Forbidden"}})])
    ex.login()
    with pytest.raises(mod.ExecutorError) as e:
        ex.ingest_once()
    assert "Forbidden" in str(e.value) or "403" in str(e.value)
    assert http.ingest_posts == 1


# --- Cobertura adicional Fase 27.1 -------------------------------------

def test_render_get_deploy_rejects_mismatched_id():
    # La API devuelve un objeto con id distinto al solicitado: debe fallar.
    rc = mod.RenderClient.__new__(mod.RenderClient)
    rc._token = "t"
    rc.service_id = mod.SERVICE_ID
    rc.timeout = 1
    rc._opener = None
    rc._call = lambda method, path, body=None: (200, {"id": "dep-other", "status": "live", "commit": {"id": mod.EXPECTED_DEPLOY_COMMIT}})
    with pytest.raises(mod.ExecutorError):
        rc.get_deploy("dep-expected")


def test_render_get_deploy_rejects_missing_id():
    rc = mod.RenderClient.__new__(mod.RenderClient)
    rc._token = "t"
    rc.service_id = mod.SERVICE_ID
    rc.timeout = 1
    rc._opener = None
    rc._call = lambda method, path, body=None: (200, {"status": "live"})
    with pytest.raises(mod.ExecutorError):
        rc.get_deploy("dep-expected")


def test_render_get_deploy_accepts_exact_id_live():
    rc = mod.RenderClient.__new__(mod.RenderClient)
    rc._token = "t"
    rc.service_id = mod.SERVICE_ID
    rc.timeout = 1
    rc._opener = None
    rc._call = lambda method, path, body=None: (200, {"id": "dep-expected", "status": "live", "commit": {"id": mod.EXPECTED_DEPLOY_COMMIT}})
    d = rc.get_deploy("dep-expected")
    assert d["id"] == "dep-expected"
    assert d["status"] == "live"


def test_ambiguous_timeout_via_run_no_second_post_and_restores():
    render = FakeRender()
    # preflight(3) + post-activate health(1) + login(2) + ingest timeout + restore health(1)
    ex, http = _executor(
        _preflight_responses() + [
            (200, {}),  # post-activate health
            (200, {"data": {"username": "u", "authenticated": True}}),
            (200, {"data": {"username": "u", "authenticated": True}}),
            TimeoutError("timed out"),
            (200, {}),  # restore health
        ],
        render=render,
        inputs=["admin", mod.CONFIRM_TEXT],
    )
    rc = ex.run()
    assert rc == 1
    assert http.ingest_posts == 1
    # sin segunda oportunidad
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"
    assert render.flags["MADRID_TRAFFIC_POLL_INTERVAL_SECONDS"] == "0"


def test_post_activation_health_failure_restores():
    render = FakeRender()
    # preflight(3) + post-activate health fails(500) + restore health(200)
    ex, http = _executor(
        _preflight_responses() + [(500, {}), (200, {})],
        render=render,
        inputs=["admin"],
    )
    rc = ex.run()
    assert rc == 1
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"
    assert http.ingest_posts == 0


def test_restore_attempts_exactly_twice_then_fails():
    render = FakeRender()
    # login(2) + restore attempt1 health(500) + restore attempt2 health(500) ; NO third response
    ex, http = _activated_ex([(200, {}), (200, {}), (500, {}), (500, {})], render=render)
    ex.login()
    with pytest.raises(mod.RestoreFailed):
        ex.restore()
    # 2 intentos de restore => 2 triggers de restore + 1 trigger de activación
    assert render.trigger_calls == 1 + 2
    # 2 wait_live de restore + 1 de activación
    assert len(render.wait_calls) == 1 + 2
    # no quedó ninguna respuesta sin consumir que indique 3er intento; y no hubo excepción por pop vacio
    # (si hubiera 3er intento, habría pedido otro health)
    assert len(http.responses) == 0


def test_restore_does_not_claim_success_when_flags_still_unsafe():
    render = FakeRender()
    ex, http = _activated_ex([(200, {}), (200, {}), (200, {}), (200, {})], render=render)
    ex.login()
    # flags se "pegan" inseguras después de cada restore
    def unsafe_after_restore():
        return {
            "MADRID_TRAFFIC_ENABLED": "true",
            "MADRID_TRAFFIC_CRS_CONFIRMED": "false",
            "MADRID_TRAFFIC_POLL_INTERVAL_SECONDS": "0",
            "ADMIN_INGEST_ENABLED": "false",
        }
    render.get_flags = unsafe_after_restore
    with pytest.raises(mod.RestoreFailed):
        ex.restore()
    # no se marcó como desactivado
    assert ex._activated is True


def test_activate_tocou_detects_deploy_status_change():
    render = FakeRender()
    ex, http = _executor(_preflight_responses(), render=render, inputs=["admin"])
    ex.preflight()
    # mismo id pero estado cambió
    render.deploy_status = "deploying"
    with pytest.raises(mod.ExecutorError):
        ex.activate()
    assert render.set_calls == []
    assert render.trigger_calls == 0


# --- Fase 29: commit exacto + validación estricta de ingesta -----------

def test_activation_fails_when_deploy_commit_differs_and_restores_no_post():
    # primer wait_live (activación) devuelve commit distinto; segundo (restore) correcto
    render = FakeRender(wait_commit=["deadbeefwrong", mod.EXPECTED_DEPLOY_COMMIT])
    # preflight(3) + restore health(1)
    ex, http = _executor(_preflight_responses() + [(200, {})], render=render, inputs=["admin"])
    rc = ex.run()
    assert rc == 1
    assert http.ingest_posts == 0
    # hubo activación de flags + restore
    assert any(c.get("MADRID_TRAFFIC_ENABLED") == "true" for c in render.set_calls)
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"
    assert render.flags["MADRID_TRAFFIC_CRS_CONFIRMED"] == "false"


def test_activation_fails_when_deploy_commit_missing_and_restores():
    render = FakeRender(wait_commit=[None, mod.EXPECTED_DEPLOY_COMMIT])
    ex, http = _executor(_preflight_responses() + [(200, {})], render=render, inputs=["admin"])
    rc = ex.run()
    assert rc == 1
    assert http.ingest_posts == 0
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"


def test_activation_fails_when_deploy_commit_malformed_and_restores():
    # commit object presente pero sin id válido
    render = FakeRender(wait_commit=[{"sha": mod.EXPECTED_DEPLOY_COMMIT}, mod.EXPECTED_DEPLOY_COMMIT])
    ex, http = _executor(_preflight_responses() + [(200, {})], render=render, inputs=["admin"])
    rc = ex.run()
    assert rc == 1
    assert http.ingest_posts == 0
    assert render.flags["MADRID_TRAFFIC_ENABLED"] == "false"


def test_restore_deploy_wrong_commit_does_not_claim_success():
    # activación OK, restore devuelve commit incorrecto en ambos intentos
    render = FakeRender(wait_commit=[mod.EXPECTED_DEPLOY_COMMIT, "wrong1", "wrong2"])
    # preflight(3) + post-activate health(1) + login no llega? restore se llama manualmente
    ex, http = _activated_ex([(200, {}), (200, {})], render=render)
    ex.login()
    # forzamos restore: el siguiente wait_live (1er intento restore) -> wrong1, 2º -> wrong2
    with pytest.raises(mod.RestoreFailed):
        ex.restore()
    assert ex._activated is True


def test_restore_deploy_commit_missing_does_not_claim_success():
    render = FakeRender(wait_commit=[mod.EXPECTED_DEPLOY_COMMIT, None, None])
    ex, http = _activated_ex([(200, {}), (200, {})], render=render)
    ex.login()
    with pytest.raises(mod.RestoreFailed):
        ex.restore()
    assert ex._activated is True


def test_activation_accepts_exact_expected_commit():
    render = FakeRender(wait_commit=[mod.EXPECTED_DEPLOY_COMMIT])
    ex, http = _executor(_preflight_responses() + [(200, {})], render=render, inputs=["admin"])
    ex.preflight()
    ex.activate()  # no debe lanzar
    assert ex._activated is True


def _ingest_response(data):
    return [(200, {}), (200, {}), (200, data)]


def test_ingest_rejects_wrong_source_key():
    ex, http = _activated_ex(_ingest_response({"data": {"status": "ok", "sourceKey": "other", "recordsProcessed": 1}}))
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_ingest_rejects_missing_source_key():
    ex, http = _activated_ex(_ingest_response({"data": {"status": "ok", "recordsProcessed": 1}}))
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_ingest_rejects_missing_records_processed():
    ex, http = _activated_ex(_ingest_response({"data": {"status": "ok", "sourceKey": "madrid_traffic_intensity"}}))
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_ingest_rejects_negative_records_processed():
    ex, http = _activated_ex(_ingest_response({"data": {"status": "ok", "sourceKey": "madrid_traffic_intensity", "recordsProcessed": -1}}))
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_ingest_rejects_string_records_processed():
    ex, http = _activated_ex(_ingest_response({"data": {"status": "ok", "sourceKey": "madrid_traffic_intensity", "recordsProcessed": "10"}}))
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_ingest_rejects_bool_records_processed():
    ex, http = _activated_ex(_ingest_response({"data": {"status": "ok", "sourceKey": "madrid_traffic_intensity", "recordsProcessed": True}}))
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_ingest_rejects_malformed_json_body_not_object():
    # HttpSession podría devolver {} en JSON inválido; simulamos también no-dict
    ex, http = _activated_ex([(200, {}), (200, {}), (200, ["not", "object"])])
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_ingest_rejects_missing_data():
    ex, http = _activated_ex(_ingest_response({"meta": {}}))
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_ingest_rejects_data_not_object():
    ex, http = _activated_ex(_ingest_response({"data": ["bad"]}))
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_ingest_rejects_status_not_ok():
    ex, http = _activated_ex(_ingest_response({"data": {"status": "error", "sourceKey": "madrid_traffic_intensity", "recordsProcessed": 0}}))
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1


def test_second_post_blocked_after_invalid_response():
    ex, http = _activated_ex(_ingest_response({"data": {"status": "ok", "sourceKey": "madrid_traffic_intensity", "recordsProcessed": -1}}))
    ex.login()
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1
    with pytest.raises(mod.ExecutorError):
        ex.ingest_once()
    assert http.ingest_posts == 1
