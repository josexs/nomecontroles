#!/usr/bin/env python3
"""Ejecutor local interactivo — ingesta supervisada única de Madrid Traffic.

Uso (solo en terminal real del propietario):
    python3 scripts/madrid_traffic_oneshot_execute.py

Este script NO forma parte de la API desplegada: es una herramienta local
del propietario, solo biblioteca estándar, sin dependencias del proyecto.

Seguridad:
- Exige TTY interactiva (stdin).
- Contraseña solo vía getpass, solo en memoria, nunca en disco ni argv.
- Sesión HTTP en memoria (cookiejar), nunca impresa.
- Sin redirecciones automáticas (cualquier 3xx es error).
- Timeouts explícitos por llamada.
- Una única petición POST de ingesta. Sin reintentos en ingesta.
- Errores sanitizados (solo código/mensaje acotados).
- Si una precondición falla, aborta sin activar nada. Si la activación ya
  ocurrió, intenta siempre restaurar las flags originales seguras.
"""
from __future__ import annotations

import getpass
import http.cookiejar
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

BASE_URL = os.environ.get("BASE_URL", "https://nomecontroles-api.onrender.com").rstrip("/")
SERVICE_ID = "srv-dcgmiaavcj2c73dv4rvg"
RENDER_API = "https://api.render.com/v1"
# Commit mergeado de PR #59. El despliegue LIVE debe contenerlo exactamente;
# si master avanza, hay que actualizar esta constante tras revisión.
EXPECTED_DEPLOY_COMMIT = "5b47b8ae4f774a54ecfb678c174239a8ce85be21"
INGEST_PATH = "/api/v1/admin/ingest/madrid_traffic_intensity"
FLAG_KEYS = [
    "MADRID_TRAFFIC_ENABLED",
    "MADRID_TRAFFIC_CRS_CONFIRMED",
    "MADRID_TRAFFIC_POLL_INTERVAL_SECONDS",
    "ADMIN_INGEST_ENABLED",
]
TEMP_FLAGS = {
    "MADRID_TRAFFIC_ENABLED": "true",
    "MADRID_TRAFFIC_CRS_CONFIRMED": "true",
    "MADRID_TRAFFIC_POLL_INTERVAL_SECONDS": "0",
    "ADMIN_INGEST_ENABLED": "true",
}
SAFE_FALLBACK = {
    "MADRID_TRAFFIC_ENABLED": "false",
    "MADRID_TRAFFIC_CRS_CONFIRMED": "false",
    "MADRID_TRAFFIC_POLL_INTERVAL_SECONDS": "0",
    "ADMIN_INGEST_ENABLED": "false",
}
CONFIRM_TEXT = "INGESTAR MADRID"


class ExecutorError(Exception):
    pass


class AuthFailed(ExecutorError):
    pass


class AmbiguousIngest(ExecutorError):
    pass


class RestoreFailed(ExecutorError):
    pass


def _is_safe_flags(flags: dict) -> bool:
    def low(v):
        return str(v or "").strip().lower()

    return (
        low(flags.get("MADRID_TRAFFIC_ENABLED")) in ("false", "0", "")
        and low(flags.get("MADRID_TRAFFIC_CRS_CONFIRMED")) in ("false", "0", "")
        and str(flags.get("MADRID_TRAFFIC_POLL_INTERVAL_SECONDS") or "").strip() in ("0", "")
        and low(flags.get("ADMIN_INGEST_ENABLED")) in ("false", "0", "")
    )


def _safe_error_body(raw: bytes) -> dict:
    """Extrae solo code/message acotados. Nunca devuelve el body completo."""
    try:
        obj = json.loads((raw or b"").decode("utf-8", errors="ignore"))
    except Exception:
        return {"code": "unreadable_response"}
    if isinstance(obj, dict):
        err = obj.get("error") or {}
        if isinstance(err, dict):
            out = {}
            for k in ("code", "message"):
                v = err.get(k)
                if isinstance(v, str) and v:
                    out[k] = v[:200]
            if out:
                return out
        return {"code": "parsed_response"}
    return {"code": "unreadable_response"}


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # tratar 3xx como error (HTTPError), no seguir


def _build_opener():
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(jar),
        _NoRedirectHandler,
    )


class HttpSession:
    """Sesión HTTP en memoria hacia la API. Sin disco, sin argv con secretos."""

    def __init__(self, base_url: str = BASE_URL, opener=None):
        self.base_url = base_url.rstrip("/")
        self._opener = opener or _build_opener()

    def request(self, method: str, path: str, body: dict | None = None, timeout: float = 30.0):
        data = None
        headers = {"Accept": "application/json"}
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self.base_url + path, data=data, method=method, headers=headers)
        try:
            with self._opener.open(req, timeout=timeout) as resp:
                raw = resp.read()
                try:
                    parsed = json.loads(raw.decode("utf-8", errors="ignore")) if raw else {}
                except Exception:
                    parsed = {}
                return int(resp.status), parsed
        except urllib.error.HTTPError as e:
            try:
                raw = e.read()
            except Exception:
                raw = b""
            return int(e.code), {"error": _safe_error_body(raw)}
        except (TimeoutError, urllib.error.URLError, OSError) as e:
            raise TimeoutError(f"{method} {path} timeout/conn error: {type(e).__name__}") from e


def load_render_token(cli_yaml_path: str | None = None) -> str | None:
    """Carga token Render desde ~/.render/cli.yaml sin guardarlo en el script.

    Solo acepta el bloque canónico del CLI (apiKey en top-level o profiles.*.apiKey).
    No recorre YAML arbitrariamente ni imprime el token.
    """
    path = cli_yaml_path or os.path.expanduser("~/.render/cli.yaml")
    try:
        text = open(path, "r", encoding="utf-8", errors="ignore").read()
    except OSError:
        return None
    # Prefer top-level apiKey (forma canónica del Render CLI).
    m = re.search(r"(?m)^apiKey\s*:\s*([A-Za-z0-9_\-]+)\s*$", text)
    if m:
        return m.group(1)
    # Fallback: apiKey bajo profiles.<name>.apiKey (indentado).
    m = re.search(r"(?m)^\s+apiKey\s*:\s*([A-Za-z0-9_\-]+)\s*$", text)
    return m.group(1) if m else None



def _deploy_commit_id(deploy: dict | None) -> str:
    """Extrae commit SHA exacto del deploy normalizado. Fail-closed."""
    if not isinstance(deploy, dict):
        raise ExecutorError("Deploy inválido (no objeto)")
    commit = deploy.get("commit")
    if not isinstance(commit, dict):
        raise ExecutorError("Deploy sin campo commit válido")
    commit_id = commit.get("id")
    if not isinstance(commit_id, str) or not commit_id.strip():
        raise ExecutorError("Deploy sin commit.id válido")
    return commit_id.strip()


def _assert_expected_commit(deploy: dict | None, *, phase: str) -> str:
    commit_id = _deploy_commit_id(deploy)
    if commit_id != EXPECTED_DEPLOY_COMMIT:
        raise ExecutorError(
            f"{phase}: commit desplegado no coincide con el esperado "
            f"(obtenido={commit_id!r}, esperado={EXPECTED_DEPLOY_COMMIT!r})"
        )
    return commit_id

class RenderClient:
    """Cliente Render mínimo (solo env-vars + deploys). Token solo en memoria."""

    def __init__(self, token: str, service_id: str = SERVICE_ID, timeout: float = 30.0, opener=None):
        self._token = token
        self.service_id = service_id
        self.timeout = timeout
        self._opener = opener or _build_opener()

    def _call(self, method: str, path: str, body: dict | None = None):
        data = None
        headers = {"Authorization": f"Bearer {self._token}", "Accept": "application/json"}
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(RENDER_API + path, data=data, method=method, headers=headers)
        try:
            with self._opener.open(req, timeout=self.timeout) as resp:
                raw = resp.read()
                try:
                    return int(resp.status), json.loads(raw.decode("utf-8", errors="ignore")) if raw else {}
                except Exception:
                    return int(resp.status), {}
        except urllib.error.HTTPError as e:
            try:
                raw = e.read()
            except Exception:
                raw = b""
            raise ExecutorError(f"Render API {method} {path} HTTP {e.code} {_safe_error_body(raw)}") from e
        except (TimeoutError, urllib.error.URLError, OSError) as e:
            raise ExecutorError(f"Render API {method} {path} error: {type(e).__name__}") from e

    @staticmethod
    def _normalize_deploy(obj: dict | None) -> dict | None:
        if not isinstance(obj, dict):
            return None
        d = obj.get("deploy", obj)
        if not isinstance(d, dict) or not d.get("id"):
            return None
        return d

    def get_deploy(self, deploy_id: str) -> dict:
        """Devuelve el deploy solicitado o falla. Nunca “busca otro”."""
        status, data = self._call("GET", f"/services/{self.service_id}/deploys/{deploy_id}")
        if status != 200 or not isinstance(data, dict):
            raise ExecutorError(f"Render deploy {deploy_id} HTTP {status}")
        d = self._normalize_deploy(data)
        if d is None or d.get("id") != deploy_id:
            raise ExecutorError(f"Render deploy {deploy_id} respuesta inesperada")
        return d

    def get_flags(self) -> dict:
        status, data = self._call("GET", f"/services/{self.service_id}/env-vars")
        if status != 200 or not isinstance(data, list):
            raise ExecutorError(f"Render env-vars HTTP {status}")
        flags = {}
        for item in data:
            ev = item.get("envVar", item) if isinstance(item, dict) else {}
            k = ev.get("key")
            if k in FLAG_KEYS:
                flags[k] = ev.get("value")
        # Exigir exactamente las 4 claves esperadas (fail-closed).
        if sorted(flags.keys()) != sorted(FLAG_KEYS):
            raise ExecutorError("Render env-vars incompleto o inesperado para flags Madrid/Admin")
        return flags

    def set_flags(self, values: dict) -> None:
        for k in FLAG_KEYS:
            if k not in values:
                raise ExecutorError(f"Falta flag requerida: {k}")
            v = str(values[k])
            status, _ = self._call("PUT", f"/services/{self.service_id}/env-vars/{k}", {"value": v})
            if status != 200:
                raise ExecutorError(f"Render set {k} HTTP {status}")

    def latest_deploy(self):
        status, data = self._call("GET", f"/services/{self.service_id}/deploys?limit=5")
        if status != 200:
            raise ExecutorError(f"Render deploys HTTP {status}")
        items = data if isinstance(data, list) else []
        for item in items:
            d = self._normalize_deploy(item)
            if d is not None:
                return d
        return None

    def trigger_deploy(self) -> str:
        status, data = self._call("POST", f"/services/{self.service_id}/deploys", {})
        if status not in (200, 201) or not isinstance(data, dict):
            raise ExecutorError(f"Render trigger deploy HTTP {status}")
        d = self._normalize_deploy(data)
        deploy_id = d.get("id") if d else None
        if not isinstance(deploy_id, str) or not deploy_id:
            raise ExecutorError("Render trigger deploy: id ausente")
        return deploy_id

    def wait_live(self, deploy_id: str, timeout_s: float = 600.0, poll_s: float = 15.0, sleep=time.sleep) -> dict:
        """Espera SOLO al deploy_id indicado. Nunca acepta un LIVE distinto."""
        if not isinstance(deploy_id, str) or not deploy_id:
            raise ExecutorError("Deploy id inválido")
        deadline = time.time() + timeout_s
        terminal_bad = {"build_failed", "update_failed", "canceled", "deactivated", "pre_deploy_failed"}
        while time.time() < deadline:
            d = self.get_deploy(deploy_id)
            st = str(d.get("status") or "")
            if st == "live":
                return d
            if st in terminal_bad:
                raise ExecutorError(f"Deploy {deploy_id} terminó en estado {st!r}")
            sleep(poll_s)
        raise ExecutorError(f"Timeout esperando deploy LIVE {deploy_id}")


def _flags_are_safe_expected(flags: dict, expected: dict) -> bool:
    """Comparación estricta: mismas 4 claves y valores seguros esperados."""
    if sorted(flags.keys()) != sorted(FLAG_KEYS) or sorted(expected.keys()) != sorted(FLAG_KEYS):
        return False
    for k in FLAG_KEYS:
        # Poll solo acepta 0; el resto solo false/0 (valores seguros).
        if k == "MADRID_TRAFFIC_POLL_INTERVAL_SECONDS":
            if str(flags.get(k) or "").strip() != str(expected.get(k) or "").strip():
                return False
            if str(flags.get(k) or "").strip() not in ("0",):
                return False
        else:
            a = str(flags.get(k) or "").strip().lower()
            b = str(expected.get(k) or "").strip().lower()
            if a != b or a not in ("false", "0"):
                return False
    return True


class Executor:
    """Orquesta A→E. Inyectable para tests con mocks (sin red real)."""

    def __init__(
        self,
        http: HttpSession,
        render: RenderClient | None,
        *,
        input_fn=input,
        getpass_fn=getpass.getpass,
        sleep=time.sleep,
        isatty_fn=None,
        wait_timeout_s: float = 600.0,
    ):
        self.http = http
        self.render = render
        self._input = input_fn
        self._getpass = getpass_fn
        self._sleep = sleep
        self._isatty = isatty_fn or (lambda: sys.stdin.isatty())
        self.wait_timeout_s = wait_timeout_s
        self._original_flags: dict | None = None
        self._activated = False
        self._ingest_attempted = False

    def require_tty(self) -> None:
        if not self._isatty():
            raise ExecutorError("Requiere terminal interactiva (stdin TTY)")

    def _snapshot_state(self) -> tuple[dict, dict]:
        """Lee flags y deploy actual. Fail-closed."""
        assert self.render is not None
        flags = self.render.get_flags()
        deploy = self.render.latest_deploy()
        if not isinstance(deploy, dict) or not deploy.get("id"):
            raise ExecutorError("Preflight: no se pudo leer deployment actual")
        return flags, deploy

    def _assert_state_unchanged(self, expected_flags: dict, expected_deploy: dict, *, phase: str) -> None:
        flags, deploy = self._snapshot_state()
        if str(deploy.get("id")) != str(expected_deploy.get("id")):
            raise ExecutorError(f"{phase}: deployment cambió desde preflight; abortar")
        if str(deploy.get("status")) != str(expected_deploy.get("status")):
            raise ExecutorError(f"{phase}: estado de deployment cambió; abortar")
        if flags != expected_flags:
            raise ExecutorError(f"{phase}: flags cambiaron desde preflight; abortar")

    # --- A. Preflight -------------------------------------------------
    def preflight(self) -> dict:
        self.require_tty()
        status, body = self.http.request("GET", "/health", timeout=15.0)
        if status != 200:
            raise ExecutorError(f"Preflight /health HTTP {status} {_safe_error_body(json.dumps(body).encode()) if body else ''}")
        status, body = self.http.request("GET", "/api/v1/traffic/points?limit=1", timeout=15.0)
        if status != 200:
            raise ExecutorError(f"Preflight traffic HTTP {status}")
        total = (body.get("meta") or {}).get("total")
        if total != 0:
            raise ExecutorError(f"Preflight: Madrid Traffic no vacío (total={total!r}); abortar")
        status, body = self.http.request("GET", "/api/v1/status", timeout=15.0)
        if status != 200:
            raise ExecutorError(f"Preflight status HTTP {status}")
        sources = {s.get("sourceKey"): s for s in (body.get("data") or {}).get("sources", []) if isinstance(s, dict)}
        for key in ("dgt_cameras_v37", "dgt_incidents_v37", "dgt_radars_v1", "mc30_cameras_tv"):
            s = sources.get(key)
            if not s or s.get("lastRunStatus") != "ok":
                raise ExecutorError(f"Preflight: fuente {key} no operativa")
        if self.render is None:
            raise ExecutorError(
                "Sin acceso Render fiable (token no disponible). "
                "Intervención manual requerida en Render Dashboard para activar/restaurar flags."
            )
        flags, deploy = self._snapshot_state()
        if sorted(flags.keys()) != sorted(FLAG_KEYS):
            raise ExecutorError("Preflight: faltan flags de Madrid/Admin en Render; abortar")
        if not _is_safe_flags(flags):
            raise ExecutorError("Preflight: flags originales no seguros o inesperados; abortar (no sobrescribir)")
        if deploy.get("status") != "live":
            raise ExecutorError(
                f"Preflight: deployment no está LIVE (status={deploy.get('status')!r}); abortar"
            )
        _assert_expected_commit(deploy, phase="Preflight")
        # Guardar snapshot observado para detectar TOCTOU antes del primer PUT.
        self._original_flags = dict(flags)
        self._preflight_deploy = dict(deploy)
        return {"total": total, "deploy_id": deploy.get("id")}

    # --- B. Activación ------------------------------------------------
    def activate(self) -> None:
        assert self.render is not None and self._original_flags is not None
        # Releer justo antes de la primera modificación: no sobrescribir cambios externos.
        expected_deploy = getattr(self, "_preflight_deploy", None)
        if not isinstance(expected_deploy, dict):
            raise ExecutorError("Activación: falta snapshot de preflight")
        self._assert_state_unchanged(self._original_flags, expected_deploy, phase="Activación")
        # Cualquier PUT puede haber aplicado cambios: desde aquí restaurar siempre.
        self._activated = True
        self.render.set_flags(TEMP_FLAGS)
        dep_id = self.render.trigger_deploy()
        deploy = self.render.wait_live(dep_id, timeout_s=self.wait_timeout_s, sleep=self._sleep)
        _assert_expected_commit(deploy, phase="Post-activación")
        status, _ = self.http.request("GET", "/health", timeout=15.0)
        if status != 200:
            raise ExecutorError(f"Post-activación /health HTTP {status}")

    # --- C. Login -----------------------------------------------------
    def login(self) -> None:
        username = self._input("Admin username: ")
        password = self._getpass("Admin password (hidden): ")
        try:
            try:
                status, body = self.http.request(
                    "POST", "/api/v1/admin/login",
                    {"username": username, "password": password}, timeout=30.0,
                )
            except TimeoutError as e:
                raise AuthFailed(f"Login timeout: {e}") from e
            if status == 429:
                raise AuthFailed("Login HTTP 429 (rate limit)")
            if status == 503:
                raise AuthFailed("Login HTTP 503 (admin no configurado)")
            if status != 200:
                raise AuthFailed(f"Login HTTP {status} {_safe_error_body(json.dumps(body).encode()) if body else ''}")
            try:
                status, body = self.http.request("GET", "/api/v1/admin/me", timeout=15.0)
            except TimeoutError as e:
                raise AuthFailed(f"/admin/me timeout: {e}") from e
            if status == 401:
                raise AuthFailed("Sesión no autorizada (/api/v1/admin/me 401)")
            if status != 200:
                raise AuthFailed(f"/api/v1/admin/me HTTP {status}")
        finally:
            password = None
            del password

    # --- D. Confirmación + ingesta única ------------------------------
    def confirm_ingestion(self) -> bool:
        text = self._input(f"Escribe {CONFIRM_TEXT} para ejecutar exactamente una ingesta: ")
        return text == CONFIRM_TEXT

    def ingest_once(self) -> dict:
        if self._ingest_attempted:
            raise ExecutorError("Ingesta ya intentada en esta ejecución; no repetir")
        self._ingest_attempted = True
        try:
            status, body = self.http.request("POST", INGEST_PATH, timeout=300.0)
        except TimeoutError as e:
            raise AmbiguousIngest(f"Timeout en ingesta (resultado ambiguo, NO repetir): {e}") from e
        if status != 200:
            safe = _safe_error_body(json.dumps(body).encode()) if isinstance(body, dict) else {"code": "http_error"}
            raise ExecutorError(f"Ingesta HTTP {status} {safe}")
        if not isinstance(body, dict):
            raise ExecutorError("Ingesta: respuesta JSON no es objeto")
        data = body.get("data")
        if not isinstance(data, dict):
            raise ExecutorError("Ingesta: campo data ausente o no objeto")
        status_value = data.get("status")
        if status_value != "ok":
            raise ExecutorError(f"Ingesta run.status={status_value!r} (se exige ok); error={data.get('error')!r}")
        source_key = data.get("sourceKey")
        if source_key != "madrid_traffic_intensity":
            raise ExecutorError(f"Ingesta: sourceKey inesperado {source_key!r}")
        rp = data.get("recordsProcessed")
        if isinstance(rp, bool) or not isinstance(rp, int) or rp < 0:
            raise ExecutorError(f"Ingesta: recordsProcessed inválido {rp!r}")
        return data

    # --- E. Restauración ----------------------------------------------
    def _restore_once(self) -> None:
        assert self.render is not None
        target = dict(self._original_flags or SAFE_FALLBACK)
        # Solo permitir restaurar a valores seguros.
        for k, safe in SAFE_FALLBACK.items():
            if k not in target or target.get(k) in (None, ""):
                target[k] = safe
        if not _flags_are_safe_expected(target, target):
            raise RestoreFailed("Valores de restauración no son seguros")
        self.render.set_flags(target)
        dep_id = self.render.trigger_deploy()
        deploy = self.render.wait_live(dep_id, timeout_s=self.wait_timeout_s, sleep=self._sleep)
        try:
            _assert_expected_commit(deploy, phase="Restauración")
        except ExecutorError as e:
            raise RestoreFailed(str(e)) from e
        # Verificación real: releer flags efectivas y health.
        actual = self.render.get_flags()
        if not _flags_are_safe_expected(actual, target):
            raise RestoreFailed("Flags efectivas tras restauración no coinciden con valores seguros")
        status, _ = self.http.request("GET", "/health", timeout=15.0)
        if status != 200:
            raise RestoreFailed(f"Restauración /health HTTP {status}")
        self._activated = False

    def restore(self) -> None:
        """Un reintento acotado. Nunca afirma éxito sin verificación real."""
        last: Exception | None = None
        for attempt in range(2):
            try:
                self._restore_once()
                return
            except Exception as e:
                last = e
                if attempt == 0:
                    # backoff corto antes del único reintento
                    self._sleep(5)
        raise RestoreFailed(f"Restauración fallida tras 2 intentos: {last}") from last

    def run(self) -> int:
        try:
            self.require_tty()
        except ExecutorError as e:
            print(f"ERROR: {e}", file=sys.stderr)
            return 2
        activated_here = False
        try:
            print("=== Madrid Traffic — ingesta supervisada única ===")
            info = self.preflight()
            print(f"Preflight OK (traffic total={info['total']}, deploy={info.get('deploy_id')})")
            self.activate()
            activated_here = True
            print("Flags temporales activos (poll=0). Deploy LIVE.")
            self.login()
            print("Sesión admin verificada.")
            if not self.confirm_ingestion():
                print("Confirmación no coincidente: ingesta NO ejecutada. Restaurando...")
                self.restore()
                activated_here = False
                print("Restaurado. Sin ingesta.")
                return 0
            run = self.ingest_once()
            print(f"Ingesta OK run.id={run.get('id')} recordsProcessed={run.get('recordsProcessed')}")
            self.restore()
            activated_here = False
            print("Restauración OK. Operación completada.")
            return 0
        except KeyboardInterrupt:
            print("\nInterrupción del usuario.", file=sys.stderr)
            if activated_here or self._activated:
                try:
                    self.restore()
                    activated_here = False
                    print("Restauración tras interrupción OK.")
                except Exception as e:
                    print(f"RESTAURACIÓN MANUAL REQUERIDA: {e}", file=sys.stderr)
                    _print_manual_recovery()
            return 130
        except AmbiguousIngest as e:
            print(f"ERROR: {e}", file=sys.stderr)
            print("NO repetir POST. Consultar /api/v1/status y conteos antes de decidir.", file=sys.stderr)
            if activated_here or self._activated:
                try:
                    self.restore()
                    activated_here = False
                except Exception as e2:
                    print(f"RESTAURACIÓN MANUAL REQUERIDA: {e2}", file=sys.stderr)
                    _print_manual_recovery()
            return 1
        except Exception as e:
            print(f"ERROR: {e}", file=sys.stderr)
            if activated_here or self._activated:
                try:
                    self.restore()
                    activated_here = False
                    print("Restauración OK tras error.")
                except Exception as e2:
                    print(f"RESTAURACIÓN MANUAL REQUERIDA: {e2}", file=sys.stderr)
                    _print_manual_recovery()
            return 1


def _print_manual_recovery():
    print("Recuperación manual en Render Dashboard (servicio nomecontroles-api):", file=sys.stderr)
    for k, v in SAFE_FALLBACK.items():
        print(f"  {k}={v}", file=sys.stderr)
    print("  Guarda y haz Deploy; espera LIVE; verifica ingestion.loop.disabled en logs y /health 200.", file=sys.stderr)


def main() -> int:
    if not sys.stdin.isatty():
        print("ERROR: requiere TTY interactiva. Lanza desde Terminal real.", file=sys.stderr)
        return 2
    token = load_render_token()
    render = RenderClient(token) if token else None
    http = HttpSession()
    ex = Executor(http, render)
    return ex.run()


if __name__ == "__main__":
    raise SystemExit(main())
