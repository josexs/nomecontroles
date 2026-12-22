# DGT Camera Image Availability Probe (D2)

**Estado:** implementado, **deshabilitado por defecto**. No activar en producción sin aprobación explícita.

## Qué hace
- Comprueba disponibilidad remota de imagen para una **muestra curada** de cámaras DGT (`sourceId`), no todo el catálogo.
- Persiste solo el **último resultado** por cámara (metadatos; sin bytes/hash/histórico de imagen).

## Seguridad / red
- Allowlist estricta: solo `https://etraffic.dgt.es` (https, host exacto, sin userinfo, sin puerto). No se siguen redirects.
- `HEAD` principal. Fallback `GET Range: bytes=0-2` solo ante `405/501`.
- Range fallback: exige `206` + `Content-Range` válido (inicio 0) + `Content-Type` imagen + firma JPEG (`FF D8 FF`).
- Si el servidor ignora Range (`200`), se clasifica conservadoramente como no disponible (`range_not_honored`) y **no se consume el cuerpo**.
- Límite duro de bytes consumidos por la app (`DGT_CAMERA_IMAGE_PROBE_MAX_BYTES`, default 4096); la lectura se detiene al confirmar firma o al alcanzar el límite. No se almacena cuerpo.

## Scheduler / concurrencia
- Scheduler independiente de ingesta DGT; no se ejecuta por request de usuario.
- Lock local en proceso + lock distribuido Mongo (`scheduler_locks`, lease TTL) para evitar ejecuciones concurrentes entre instancias.
- Despliegue actual: contenedor single-process uvicorn (1 worker). Si se escala a múltiples réplicas/workers, el lock Mongo evita solapamiento; mantener monitor deshabilitado salvo operación controlada.
- Errores por cámara no abortan lote; secuencial con pausa.

## Activación manual (entorno controlado)
Configurar env:
- `DGT_CAMERA_IMAGE_PROBE_ENABLED=true`
- `DGT_CAMERA_IMAGE_PROBE_INTERVAL_SECONDS=1800` (o 900-1800)
- `DGT_CAMERA_IMAGE_PROBE_TIMEOUT_SECONDS=8`
- `DGT_CAMERA_IMAGE_PROBE_MAX_BYTES=4096`
- `DGT_CAMERA_IMAGE_PROBE_PAUSE_MS=300`
- `DGT_CAMERA_IMAGE_PROBE_STALE_AFTER_SECONDS=3600`
- `DGT_CAMERA_IMAGE_PROBE_SOURCE_IDS=...` (muestra curada)

Desactivar: `DGT_CAMERA_IMAGE_PROBE_ENABLED=false`.

## Semántica
- `available/unavailable/unknown/stale_check` = disponibilidad observada en el momento de comprobación.
- **No** es hora de captura, **no** es frescura visual, **no** detecta placeholder/estancamiento (D3).
