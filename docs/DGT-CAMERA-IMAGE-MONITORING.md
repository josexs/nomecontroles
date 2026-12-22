# DGT camera image monitoring (D2 / D3a)

> Estado: **D3a mergeado y validado localmente**. Flags desactivados por defecto. **Sin deploy específico, sin activación en Render/PRO y sin probes reales ejecutados en esta fase de cierre.**

## Referencias

- PR D2 (disponibilidad, mergeada): #40 — merge commit `3551d6b8118be5bc3da7730b9d793480188dd6f1` (`feat: add lightweight DGT camera availability monitoring`).
- PR D3a (fingerprint piloto, mergeada): #42 — https://github.com/josexs/nomecontroles/pull/42 — merge commit `3f98b98d0e8a7c129c9fc2e46c624312ba3c6dd5` (`feat(cameras): add D3a image fingerprint pilot (#42)`).
- Validación local de cierre (esta fase): worktree aislado sobre `origin/master@3f98b98` (sin cambios de código/config, sin DGT real, sin DB prod).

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

## Siguiente paso (no ejecutado)

- Mantener D3a apagado.
- Si se autoriza: activación controlada solo en entorno autorizado, muestra 12 cámaras, observabilidad interna, sin claims públicos. No iniciar D3b.
