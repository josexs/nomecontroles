# Madrid Traffic — First Supervised Ingestion Readiness (Fase 6)

**Estado:** PREPARACIÓN SOLO. **NO se ejecutó ingesta. NO se escribió en MongoDB Atlas. NO se cambió config en Render. NO se activó polling.**

## 1) Evidencia CRS (referencia)

- **Veredicto:** CONFIRMADO `EPSG:25830` (ETRS89 / UTM zona 30N).
- **Evidencia:** cruce oficial catálogo 202468 (utm_x/utm_y/lat/lon) vs XML 202087 (st_x/st_y por `idelem`), n=4.854 emparejados: conversión EPSG:25830 = **error 0.000 m** (min/p50/p95/p99/max/mean); EPSG:23030 = **77.454 m** (descartado). UTM↔UTM coinciden (4.657/4.854 dentro de 1 m). Muestras repartidas por distritos.
- **Informe completo:** `docs/MADRID-TRAFFIC-CODE-REVIEW-SECOND.md` (sección CRS + muestras + URLs oficiales).

Nota: el guard de código `MADRID_TRAFFIC_CRS_CONFIRMED` sigue en `false` por defecto (protección conservadora). Debe ponerse a `true` **solo** en el contexto controlado de la ejecución autorizada.

## 2) Estado actual verificado (código/config)

- Transformación: `apps/api/src/nomecontroles_api/adapters/madrid_traffic.py` usa UTM zona 30N / GRS80 (ETRS89) → WGS84; solo acepta `EPSG:25830` (rechaza otros CRS). Bounds Madrid WGS84 aplicados.
- Guardas:
  - `MADRID_TRAFFIC_CRS_CONFIRMED=false` default (`core/config.py`).
  - Servicio bloquea antes de fetch/parse/upsert si `crs_confirmed` es false (`services/madrid_traffic_ingestion.py`).
  - `MADRID_TRAFFIC_ENABLED=false` default; `MADRID_TRAFFIC_POLL_INTERVAL_SECONDS=0` default.
  - Admin trigger rechaza si `admin_ingest_enabled` false o si fuente Madrid no habilitada (`api/app.py`).
  - Loop periódico solo arranca si `enabled && poll_interval_seconds > 0`.
- Endpoint admin: `POST /api/v1/admin/ingest/madrid_traffic_intensity` (allowlist). Protecciones: sesión admin (`_require_admin`), origin/proxy check (`_origin_allowed`), `ADMIN_INGEST_ENABLED`, `MADRID_TRAFFIC_ENABLED` para Madrid, lock/409 si ya corre.
- Persistencia: upsert por `(source.name, sourceId)`; sin borrado por ausencia; guard min_records (500) + ratio relativa (0.7 configurable); `error=S` => `reliability=unreliable`.
- SSRF: https + allowlist `datos.madrid.es`, redirects validados, max 3, timeout/max_bytes.
- BBox Mongo: GeoJSON Polygon (2dsphere). Validado en memoria y en Mongo local efímero (no Atlas).

## 3) Configuración exacta para ejecución única (SOLO cuando se autorice)

**Objetivo:** 1 ejecución manual, sin polling, sin exponer polling.

Variables (solo en el runtime controlado de la ejecución; **no cambiar Render ahora**):

```env
MADRID_TRAFFIC_CRS_CONFIRMED=true      # requerido por guard de servicio (evidencia confirmada)
MADRID_TRAFFIC_ENABLED=true            # requerido por admin trigger / gating de fuente
MADRID_TRAFFIC_POLL_INTERVAL_SECONDS=0 # OBLIGATORIO: sin polling
ADMIN_INGEST_ENABLED=true              # solo para permitir el trigger manual; desactivar tras uso
# Mantener el resto igual. No tocar DGT/MC30.
```

**No configurar:** ningún intervalo de poll > 0. No activar MC30. No tocar `DGT_*`.

## 4) Endpoint y permisos requeridos

- **Endpoint:** `POST /api/v1/admin/ingest/madrid_traffic_intensity`
- **Auth:** sesión admin válida (cookie) + origin/proxy permitido por `ADMIN_INGEST_*`/proxy-origin existente.
- **Precondiciones runtime:** `ADMIN_INGEST_ENABLED=true`, `MADRID_TRAFFIC_ENABLED=true`, `MADRID_TRAFFIC_CRS_CONFIRMED=true`, `MADRID_TRAFFIC_POLL_INTERVAL_SECONDS=0`.
- **Respuesta esperada:** envelope con `IngestionRunOut` (`status=ok|error`, `recordsProcessed`, `recordsInserted/Updated`, `durationMs`, `error` sanitizado). 403 si disabled; 409 si ya corre.

## 5) Preflight (antes de autorizar)

1. Confirmar evidencia CRS en `docs/MADRID-TRAFFIC-CODE-REVIEW-SECOND.md` (PASS ya).
2. Confirmar suite tests PASS en worktree (`pytest tests -q` EXIT:0).
3. Confirmar en runtime objetivo: `MADRID_TRAFFIC_POLL_INTERVAL_SECONDS=0` y fuente no activa.
4. Confirmar backup/rollback plan (sin borrado masivo; ver §8).
5. Confirmar Mongo Atlas accesible y con índice único `traffic_points (source.name,sourceId)` (solo lectura de verificación).
6. Confirmar que no se toca MC30/DGT: no variables MC30/DGT cambiadas, no endpoints MC30.
7. Snapshot de conteos previos (solo lectura): `traffic_points` total y por `source.name='Ayuntamiento de Madrid (tráfico intensidad)'` (esperado 0 antes de primera ingesta).
8. Ventana de baja carga; operador presente.

## 6) Resultados esperados

- `lastRunStatus=ok`, `recordsProcessed` ~**4.900** (referencia observada 4.903; puede variar ligeramente por snapshot real).
- `source.name` = `Ayuntamiento de Madrid (tráfico intensidad)`; `sourceId` = idelem.
- IDs estables `madrid_pm:{idelem}`.
- Coordenadas WGS84 dentro de Madrid (lat ~40.3–40.6, lon ~-3.9– -3.5). Sin puntos fuera.
- Registros con `error=S` en feed => `error=true`, `reliability=unreliable` (no tratados como válidos para estado de tráfico).
- Sin duplicados por `(source.name,sourceId)`.
- `source_status`/`ingestion_runs` actualizados para `madrid_traffic_intensity`.
- DGT y MC30 sin cambios de conteo/estado.

## 7) Criterios PASS / FAIL

**PASS (todos):**
- Run `ok`; recordsProcessed en rango razonable (>= 4.500 y cercano a 4.900, salvo incidencia real de fuente).
- `traffic_points` insertados = recordsProcessed (primera vez) y sin duplicados.
- 0 docs con geometry fuera de bbox Madrid.
- `error=true` => `reliability=unreliable` (muestreo).
- Segunda ejecución (solo si se autoriza): `ok`, sin duplicados, conteo estable (updates esperados), sin borrados.
- Conteos DGT/MC30 inalterados.
- Polling sigue en 0; fuente deshabilitada tras operación.

**FAIL (cualquiera):** run error; conteo anómalo (< min_records/guardia); coords fuera de Madrid; duplicados; cambios en DGT/MC30; polling activado; CRS guard no respetado.

## 8) Rollback conservador (sin ejecutar ahora)

- **Primera medida:** desactivar `ADMIN_INGEST_ENABLED=false` y `MADRID_TRAFFIC_ENABLED=false` (y mantener poll 0). Esto detiene nuevas ejecuciones.
- **Datos:** no borrar automáticamente. La ingesta es upsert-only y no elimina. Si hay que revertir datos, requerirá autorización expresa y script de borrado acotado por `source.name="Ayuntamiento de Madrid (tráfico intensidad)"` (solo bajo aprobación).
- **No** tocar colecciones DGT/MC30.
- **No** reactivar polling.

## 9) Acciones que requieren autorización expresa

1. Establecer `MADRID_TRAFFIC_CRS_CONFIRMED=true` en runtime controlado (cambio de config/env).
2. Establecer temporalmente `MADRID_TRAFFIC_ENABLED=true` y `ADMIN_INGEST_ENABLED=true` para el 1-shot (y revertir después).
3. Ejecutar el `POST /api/v1/admin/ingest/madrid_traffic_intensity` (genera HTTP a datos.madrid.es + escrituras MongoDB).
4. (Opcional) segunda ejecución de idempotencia.
5. Cualquier borrado de datos Madrid traffic (no recomendado/ no planificado).
6. Cualquier activación de polling o exposición en prod.

## Veredicto

**READY (para ejecución supervisada ÚNICA) — condicionado a autorización expresa de los pasos §9 y a NO habilitar polling.**

No ejecutar la ingesta en esta fase. No se realizaron cambios en Render/GitHub/Vercel/Mongo/Atlas/MC30.
