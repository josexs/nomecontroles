# DGT camera image monitoring (D2 / D3a)

> Estado: **D2/D3a implementados en master; ejecución automática NO VIABLE bajo restricciones actuales (B1).** Flags desactivados por defecto. **No hay monitorización D2 real activa** (sin activación, sin probes DGT reales validados en operación, sin conectividad GitHub Actions→Atlas validada).

## Referencias

- PR D2 (disponibilidad, mergeada): #40 — merge commit `3551d6b8118be5bc3da7730b9d793480188dd6f1` (`feat: add lightweight DGT camera availability monitoring`).
- PR D3a (fingerprint piloto, mergeada): #42 — merge commit `3f98b98d0e8a7c129c9fc2e46c624312ba3c6dd5` (`feat(cameras): add D3a image fingerprint pilot`).
- PR doc técnica D2/D3a (mergeada): #43 — merge commit `39a3d21c6e01f957b7101aea63aaa8a79197f3e6` (`docs(cameras): close out D2/D3a image monitoring`).
- PR CLI one-shot D2 (mergeada): #44 — merge commit `9c5e8fb289e80e4202e4bd58a83d36d00b1f2bd5` (`feat(cameras): add one-shot D2 camera probe command`).
- PR workflow GitHub Actions scheduler (mergeada): #45 — merge commit `ea117eeb57ecbd99a8e7a5dbe65406b85a471820` (`feat(cameras): add scheduled D2 probe workflow`).
- PR wiring mínimo Mongo D2 (mergeada): #46 — merge commit `05dd884219873afa57bde1064453b6916eab4dc5` (`feat(cameras): add minimal D2 probe wiring`).
- Validación local cierre D3a (histórica): worktree aislado sobre `origin/master@3f98b98` (sin cambios de código/config, sin DGT real, sin DB prod).
- Base de este cierre documental: `origin/master@05dd884219873afa57bde1064453b6916eab4dc5` (inspección READ-ONLY).

## Alcance y principios

- Muestra fija y curada (12 cámaras DGT): `161041,163996,161042,163994,168411,161040,169708,169709,1002,1139,168002,167982`.
- Solo URLs `https://etraffic.dgt.es/...` (allowlist estricta: https, host exacto, sin credenciales/puerto). Sin redirects (`follow_redirects=False`).
- Sin descarga/almacenamiento/proxy de imágenes completas en backend; no se persisten bytes de imagen.
- Schedulers desactivados por defecto; activación manual/opt-in por flags.
- Sin afirmaciones públicas de “cámara estancada”, “avería” ni hora real de captura. D3a es señal técnica interna de identidad de bytes.

## Arquitectura (separación D2 / D3a)

### D2 — disponibilidad de imagen (ligero)

- Objetivo: comprobar disponibilidad HTTP de la URL de imagen (no contenido/captura).
- Flujo: `HEAD` primero; fallback `GET` con `Range: bytes=0-2` solo ante `405/501`.
- Validación Range estricta: `206`, `Content-Range` exacto para `bytes 0-2/<total>`, firma JPEG (`FF D8 FF`), tope de bytes leídos.
- Resultado persistido por cámara (`camera_image_checks`): estado disponible/no disponible, código de error, timestamps, `contentLength`/`etag`/`lastModified` cuando aplica (metadatos HTTP, **no** hora de captura).
- Expuesto en API como `imageAvailability` (opcional) para las cámaras de la muestra; UI muestra disponibilidad técnica, no “última captura real”.

### D3a — fingerprint SHA-256 (piloto interno)

- Objetivo: detectar cambio/no cambio de **bytes exactos** de imagen (señal técnica).
- Modo: `GET` streaming acotado, hash SHA-256 incremental. Solo se ejecuta cuando D2/D3a están habilitados.
- Límite duro: `DGT_CAMERA_IMAGE_FINGERPRINT_MAX_BYTES` (default `262144` = 256 KiB).
  - Si `Content-Length` conocido y > límite: no se itera el cuerpo (`content_too_large`).
  - Si durante streaming se supera el límite: se aborta; se valida firma JPEG con prefijo mínimo necesario, pero no se hashean/guardan bytes sobre el límite.
- Integridad/completitud:
  - Se exige firma JPEG válida.
  - Si `Content-Length` presente: bytes leídos deben coincidir exactamente.
  - Si `Content-Length` ausente: se exige EOI JPEG (`FF D9`) al final (heurística conservadora para evitar persistir truncados).
  - Si no se puede demostrar completitud/validez: no se persiste fingerprint nuevo; se preserva el anterior.
- Persistencia D3a (campos opcionales, compat con docs antiguos): `contentSha256`, `contentBytes`, `contentCheckedAt`, `consecutiveSameContentCount`, `lastDifferentContentAt`, `contentErrorCode`.
- Actualización Mongo atómica (pipeline condicional) cuando el fingerprint se calcula:
  - Actualiza `contentSha256`, `contentBytes`, `contentCheckedAt` y limpia `contentErrorCode`.
  - Mismo hash: incrementa `consecutiveSameContentCount`.
  - Hash diferente con hash anterior existente (no nulo): pone `consecutiveSameContentCount=1` y actualiza `lastDifferentContentAt`.
  - Doc inexistente/previo nulo: manejado por la actualización condicional (`$ifNull`/pipeline).
- Si D3a está habilitado pero no se calcula fingerprint (error/too large/no disponible): se preservan los campos D3a previos y solo se actualizan `contentErrorCode` y `contentCheckedAt` (además del estado D2).

### Separación D2 / D3a (invariante)

- D2 y D3a se mantienen separados en persistencia y significado: D2 refleja disponibilidad/validación de respuesta de imagen; D3a refleja identidad de bytes (fingerprint) cuando puede calcularse.
- `content_too_large` (dos rutas, según `_probe_url_d3a`):
  - **Ruta A — `Content-Length` conocido > límite:** se detecta por `Content-Length`, no se consume/itera el body y no se valida firma JPEG. Con HTTP 200 y `Content-Type: image/*`, D2 puede permanecer `available`; D3a registra `content_too_large`; se preserva el fingerprint anterior.
  - **Ruta B — límite superado durante streaming:** se lee hasta detectar el exceso (sin hashear/guardar bytes sobre el límite) y se valida el prefijo JPEG mínimo cuando está disponible. Si la firma es válida, D2 puede permanecer `available` y D3a registra `content_too_large`. Si la firma es inválida, D2 queda `unavailable` (y D3a no guarda fingerprint). En ambos casos se preserva el fingerprint anterior.
- Truncado, cuerpo incompleto, firma inválida, timeout o error de lectura en el modo D3a (GET): pueden producir D2 `unavailable` porque no se ha podido validar correctamente una respuesta completa/usable para ese check. En esos casos tampoco se persiste fingerprint nuevo y se preservan los campos D3a previos.
- Con D3a desactivado, el comportamiento D2 se mantiene (ruta D2 original).

## Flags y defaults (apagados)

Configuración (`apps/api/src/nomecontroles_api/core/config.py`, reflejada en `.env.example`):

- `DGT_CAMERA_IMAGE_PROBE_ENABLED=false` — habilita scheduler/probe D2.
- `DGT_CAMERA_IMAGE_PROBE_INTERVAL_SECONDS=1800`
- `DGT_CAMERA_IMAGE_PROBE_TIMEOUT_SECONDS=8`
- `DGT_CAMERA_IMAGE_PROBE_MAX_BYTES=4096` (D2/range)
- `DGT_CAMERA_IMAGE_PROBE_PAUSE_MS=300`
- `DGT_CAMERA_IMAGE_PROBE_STALE_AFTER_SECONDS=3600`
- `DGT_CAMERA_IMAGE_PROBE_SOURCE_IDS=161041,163996,161042,163994,168411,161040,169708,169709,1002,1139,168002,167982`
- `DGT_CAMERA_IMAGE_FINGERPRINT_ENABLED=false` — habilita D3a (solo tiene efecto real junto al probe).
- `DGT_CAMERA_IMAGE_FINGERPRINT_MAX_BYTES=262144` (256 KiB)

**Estado operativo:** todos los flags relevantes en default apagado; no se activaron en producción/Render.

## Validación local (cierre D3a)

Ejecutada en worktree aislado sobre `3f98b98` (sin modificar código/config, sin peticiones reales a DGT, sin DB de producción):

- `uv run python -m py_compile ...` (probe/repos/app) — PASS.
- `uv run --extra dev pytest tests/test_camera_image_probe.py tests/test_mongo_camera_image_checks.py -q` — PASS.
- `uv run --extra dev pytest -q` (suite backend completa) — PASS (exit 0).

Cobertura verificada (tests/mocks): D2 activo con D3a off; D3a on; primer fingerprint; mismo hash consecutivo; cambio de hash; imagen > límite (con/sin Content-Length); Content-Length ausente; truncado/CL mismatch; firma JPEG inválida; Content-Type incorrecto; respuesta HTTP 404/error HTTP (test explícito 404); redirect; timeout; error de lectura en streaming; preservación de fingerprint previo ante errores; compatibilidad Mongo con docs antiguos sin campos D3a; atomicidad Mongo (same/different hash); semántica equivalente en repositorio in-memory (usada por tests de servicio); CL>cap no itera cuerpo; primer chunk sobre cap con firma válida/inválida.

## Limitaciones conocidas

- Hash SHA-256 idéntico = bytes idénticos observados en la respuesta acotada; **no** demuestra imagen “estancada”, cámara averiada ni hora real de captura.
- Hash distinto = bytes distintos; puede deberse a cambio real, recompresión, overlay/timestamp embebido, etc. (no concluyente por sí solo).
- Sin `Content-Length`, la completitud se acepta solo con EOI JPEG (`FF D9`) (conservador; adecuado para JPEG).
- D3a activo implica descargar cuerpo acotado (más coste que D2 HEAD); mantener muestra pequeña y flags apagados hasta decisión explícita.
- No se realizaron probes reales a DGT en esta fase de cierre/validación.

## Cierre operativo (B1) — ejecución automática

### Arquitectura implementada (lista, no activada)

- **D2 (disponibilidad):** `CameraImageProbeService` + repositorio `camera_image_checks` + lock de ejecución (`scheduler_locks`) + exposición `imageAvailability` (solo disponibilidad HTTP observada; no frescura/captura).
- **D3a (fingerprint piloto):** extensión opcional en el mismo probe/registro, desactivada por defecto y bloqueada para el piloto one-shot cuando `DGT_CAMERA_IMAGE_FINGERPRINT_ENABLED=true`.
- **CLI one-shot:** `python -m nomecontroles_api.camera_image_probe --once` (`apps/api/src/nomecontroles_api/camera_image_probe.py`). Con D2 desactivado sale con exit 0 antes de conectar a Mongo/DGT (`skipped/disabled`).
- **Wiring mínimo D2:** `build_camera_image_probe_services()` (`apps/api/src/nomecontroles_api/api/app.py`) conecta Mongo, hace `ping`, inicializa solo `MongoCameraRepository` (lectura catálogo), `MongoCameraImageCheckRepository` y `MongoProbeExecutionLock`, y asegura índices solo de `camera_image_checks` y `scheduler_locks`. No inicializa ingestas/purge/FastAPI/schedulers ni repos globales.
- **Workflow scheduler:** `.github/workflows/d2-camera-image-probe.yml` (schedule `*/30 * * * *` UTC + `workflow_dispatch`, `master` only, `contents: read`, concurrency sin cancelación, timeout 5 min). Ejecuta el CLI en modo **disabled**.

### Separación D2 / D3a

- D2 y D3a permanecen separados por flag, semántica y persistencia. D2 indica disponibilidad HTTP observada de la URL; D3a es señal técnica interna de identidad de bytes (no activada).
- D3a no se activa por esta documentación ni por el workflow actual.

### Estado de feature flags / operación

- `DGT_CAMERA_IMAGE_PROBE_ENABLED=false` (default y valor forzado en workflow).
- `DGT_CAMERA_IMAGE_FINGERPRINT_ENABLED=false` (default y valor forzado en workflow).
- **GitHub Actions (inspeccionado en repo):** workflow con flags forzados a `false` y sin secrets Mongo configurados en el YAML.
- **Render/PRO:** no se realizó activación D2/D3a en el alcance de estas fases; no se hizo inspección externa reciente de su configuración en esta investigación.
- **Atlas:** no se consultó ni modificó su configuración/red/roles durante B1 (solo documentación/código local).

### Resultado investigación B1

- **Veredicto: NO VIABLE** para ejecución automática gratuita y segura bajo restricciones actuales.
- Motivos:
  - GitHub-hosted runners usan IPs dinámicas/compartidas; no hay IP fija garantizada para allowlist.
  - Los rangos IP publicados por GitHub (`meta` API, `actions`) son amplios/cambian y GitHub desaconseja allowlistearlos para acceso a recursos internos (amplían superficie).
  - MongoDB Atlas M0 no soporta private endpoints ni VPC peering (según límites oficiales de M0).
  - Larger runners con IP estática requieren plan/coste (no 0€).
  - Render Cron Job y VPS descartados por restricciones de coste/infra.
- Evidencia de limitación: no se ejecutó D2 real ni se validó conectividad GitHub Actions→Atlas. El smoke test de Actions validó solo el modo `disabled`.

### Alternativa restante (no automática)

- Ejecución **manual puntual** del CLI one-shot **solo para D2** (no D3a), desde una máquina con IP ya autorizada en Atlas, únicamente con autorización expresa. No constituye monitorización continua ni scheduler automático.
- Condiciones explícitas para esa ejecución manual (si se autoriza): `DGT_CAMERA_IMAGE_PROBE_ENABLED=true`, `DGT_CAMERA_IMAGE_FINGERPRINT_ENABLED=false`, máquina con IP ya autorizada en Atlas, y autorización expresa antes de ejecutar.
- El CLI one-shot actual rechaza D3a (`DGT_CAMERA_IMAGE_FINGERPRINT_ENABLED=true` => error de configuración exit 2); por tanto no permite ejecutar D3a.

### Condiciones para reabrir

1. Nueva opción gratuita y segura de conectividad compatible con M0/Atlas y las restricciones.
2. Existencia confirmada de una máquina/red ya autorizada para ejecución manual puntual (sin automatización).
3. Aceptación expresa de coste mensual (p. ej. mecanismo gestionado) y de la superficie operativa asociada.
4. Autorización explícita separada para cualquier cambio de workflow/secrets/flags y para cualquier probe real.

### Limitaciones (cierre)

- No se ha ejecutado D2 real contra DGT en operación.
- No se ha validado conectividad real GitHub Actions→MongoDB Atlas.
- No hay monitorización activa de cámaras. La disponibilidad HTTP, cuando exista en el futuro, no equivale a frescura de captura, antigüedad real de imagen ni estado de avería.
- D3a permanece desactivado; no iniciar D3b.
