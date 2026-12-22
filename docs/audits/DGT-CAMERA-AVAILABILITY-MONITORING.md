# DGT Camera Availability Monitoring — Diseño (READ-ONLY)

**Fecha:** 2026-12-21  
**Fase:** D2 diseño/auditoría (sin implementación)  
**Commit auditado:** `adbbb552b9f59ee60e6cebb361977956a07647cc` (`origin/master`, PR #39 mergeada).  
**Restricción:** sin cambios de código/modelos/API/Mongo/ingesta/schedulers/config prod/frontend/deps; sin deploy.

## 1. Estado inicial
- Base verificada: `origin/master@adbbb55` (incluye PR #39 / D1).
- D1 ya separa en UI: catálogo observado / carga imagen navegador / hora de captura no confirmada.
- No existe monitorización persistida de disponibilidad remota de imágenes.
- Evidencia previa reutilizada (`DGT-CAMERA-IMAGE-RELIABILITY.md`): 11 cámaras, 22 requests (11 HEAD + 11 GET Range `bytes=0-2`, solo firma JPEG en memoria), secuenciales, sin almacenar imágenes. **Peticiones HTTP nuevas en D2: 0.**

## 2. Arquitectura actual
- FastAPI single-process (Uvicorn), wiring en lifespan; schedulers in-process (`asyncio` tasks + `asyncio.to_thread()`, lock no bloqueante). Patrón existente: ingesta incidentes/cámaras/radares + purge retención.
- Mongo: `cameras`, `source_status`, `ingestion_runs`. `Camera` guarda metadatos (`imageUrl`, `lastUpdateAt`, `observedAt`, `status=unknown`, freshness por observedAt). No guarda salud de imagen remota.
- Imagen: hotlink directo navegador a `https://etraffic.dgt.es` (validado por adaptador). Sin proxy/backend download.

## 3. Mecanismos HTTP evaluados
### A. HEAD (principal recomendado)
- Pros: sin cuerpo, bajo coste; muestra 11/11 devolvió 200 + `image/jpeg` + `Content-Length` + `Last-Modified` + `Cache-Control` + `Accept-Ranges: bytes`.
- Contras: no garantiza GET OK; ETag ausente en muestra.

### B. GET con Range pequeño (fallback acotado)
- Pros: confirma lectura parcial/firma JPEG (`ffd8ff`, 11/11 en muestra `bytes=0-2`).
- Contras: servidor puede ignorar Range y devolver cuerpo completo => requiere stream + límite duro de bytes + corte inmediato. Solo fallback.

### C. GET completo
- No recomendado (descarga completa innecesaria).

### D. Cabeceras
- `Last-Modified`: señal HTTP de cambio/publicación, **no** timestamp de captura.
- `ETag`: ausente (no fiable).
- `Cache-Control`: corto (5-112s) en muestra; cache, no captura.
- `Content-Type/Length`: validación de disponibilidad básica.

## 4. Evidencias y limitaciones
- DGT soporta HEAD y Range (muestra). No repetimos probes.
- Limitaciones: muestra puntual; no detecta placeholder/imagen estancada; HTTP 200 no equivale a captura reciente ni a utilidad visual.

## 5. Diseño técnico recomendado
- **Implementar D2 sí, pero acotado** (disponibilidad observada, no captura).
- Servicio in-process independiente (como purge), deshabilitado por defecto, lock no bloqueante, `to_thread`.
- **HTTP:** HEAD principal; fallback `GET Range bytes=0-0/0-2` solo si HEAD no válido, con stream + max bytes (ej. 4KB) + cierre inmediato. Nunca GET completo.
- Validar URL antes de request: https + host `etraffic.dgt.es` + sin userinfo + sin puerto custom; no seguir redirects off-host.
- No ejecutar por request de usuario; no acoplar a ingesta DGT.

## 6. Modelo de disponibilidad
Estados: `available` (check OK + content-type imagen), `unavailable` (error confirmado/timeout/http malo/content-type no imagen), `unknown` (nunca comprobada), `stale_check` (último check demasiado antiguo).
Campos mínimos: `cameraId/sourceId`, `checkedAt`, `checkType` (head/range_get), `result`, `httpStatus`, `contentType`, `contentLength`, `lastModified` (HTTP, no captura), `latencyMs`, `errorCode` sanitizado, opcional `consecutiveFailures`.
Semántica: **disponibilidad de fuente en momento de comprobación**; no frescura de captura ni calidad.

## 7. Frecuencia y límites
- Alcance inicial: solo 12-20 cámaras prioritarias (Navacerrada/Cotos/accesos + control pequeño), no 1983.
- Frecuencia inicial: cada 15-30 min.
- Secuencial (concurrencia 1), pausa 200-500ms, timeout 5-8s, 0-1 retry suave en fallo transitorio, backoff si fallos masivos.
- Deshabilitado por defecto (`*_ENABLED=false`).

## 8. Persistencia y retención
- Upsert último estado por cámara (`camera_image_checks` o campo dedicado) + resumen de corrida opcional. Sin bytes/hash/histórico de imagen.
- Retención: último estado vigente; histórico detallado solo si se justifica (TTL corto 7-30 días). Índice por cameraId/sourceId + checkedAt.

## 9. Integración API/frontend (futuro)
- Exponer `imageAvailability`, `imageCheckedAt` (+ opcional `imageLastModified` etiquetado como HTTP).
- UI: “Disponibilidad de imagen comprobada: ... (fecha)” separado de catálogo/carga navegador/captura no confirmada (D1).
- Check antiguo => `stale_check`/sin comprobación reciente. Nunca mostrar Last-Modified como captura.

## 10. Seguridad y costes
- Anti-SSRF: allowlist estricta DGT, sin redirects off-host.
- Límites: timeout, max bytes, secuencial, muestra pequeña.
- Coste VPS/Mongo mínimo; sin infra nueva.

## 11. Tests necesarios (si se implementa)
- Allowlist URL/redirects; clasificador resultados; fallback Range con byte cap; repo upsert/stale; API backward-compatible; scheduler lock/disabled.

## 12. Archivos a modificar (futura D2)
- `apps/api/src/nomecontroles_api/core/config.py`, nuevo servicio `camera_image_probe`/similar, wiring en `api/app.py`, modelos/schemas/repos (mongo+memory), tests API, docs env; frontend solo para mostrar campos si se exponen.

## 13. Riesgos / decisiones pendientes
- HEAD!=GET raro; Last-Modified malinterpretado; disponible!=útil/actual; escalar catálogo completo = carga innecesaria.

## 14. Alcance exacto PR D2
- Incluye: probe acotado (cámaras prioritarias), HEAD+Range fallback acotado, allowlist, último estado persistido, API/UI disponibilidad monitorizada separada.
- Excluye: D3 (fingerprint/estancamiento/hash/histórico contenido/captura real), catálogo completo, cambios ingesta DGT, deploy.

## Cierre (recomendación)
- **¿Merece la pena?** Sí, acotado.
- **Mecanismo:** HEAD principal; GET Range pequeño acotado solo fallback; nunca GET completo.
- **Frecuencia inicial:** 15-30 min, 12-20 cámaras, secuencial, timeout 5-8s, 0-1 retry suave.
- **Evitar carga:** allowlist, disabled por defecto, muestra curada, secuencial, pausas, sin requests por usuario, lock.
- **Garantizable:** “disponibilidad comprobada en fecha X / error / desconocida” (HTTP-level). 
- **Fuera (D3):** estancamiento/placeholder/captura real/fingerprint.
