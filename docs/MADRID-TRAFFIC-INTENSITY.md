# Madrid Traffic Intensity (Ayto. Madrid) — Backend (Phase 2)

## Scope
Backend-only integration for Madrid municipal traffic intensity points (PM). Source remains **disabled by default** (no polling, no automatic ingestion, no activation). No MongoDB writes performed by this change; no real ingestion executed.

## Source (evidence)
- Dataset: **Tráfico. Datos del tráfico en tiempo real** (Ayuntamiento de Madrid, datos.madrid.es) — `202087-0-trafico-intensidad`.
- Resource URL (default): `https://datos.madrid.es/egob/catalogo/202087-0-trafico-intensidad.xml` (follows redirect).
- License: CC BY 4.0 (dataset page). Portal shows overload/access restriction notice.
- Observed sample (2026-12-26): root `<pms><fecha_hora>...</fecha_hora>` + **4903 `<pm>`** records, ~2.2 MB.
- Real fields: `idelem, descripcion, accesoAsociado, intensidad, ocupacion, carga, nivelServicio, intensidadSat, error, subarea, st_x, st_y`.
- Observed semantics: `error` is `N`/`S` (457 `S` in sample); numeric values can be missing; coords are decimal-comma projected meters.

## CRS decision (evidence-based)
- `st_x/st_y` are projected meter coordinates in Madrid range (e.g. `436004.10, 4472588.47`), consistent with **ETRS89 / UTM zone 30N (EPSG:25830)**, the standard projected CRS used by Madrid/Spain official geodata.
- Numerical verification (deterministic UTM zone 30N / GRS80-ETRS89 formula): `436004.103195086, 4472588.47356732` (PM 3409, Sepúlveda N-S) converts to **40.401447, -3.754152 (WGS84)**, which falls in Madrid (Carabanchel/Latina area) matching the description; `440272.754652446, 4466858.45465867` (Alcocer) converts to **40.350145, -3.703315** (Villaverde area).
- Implementation uses **EPSG:25830** by default, configurable via `MADRID_TRAFFIC_SOURCE_CRS`. Unsupported CRS values fail loudly (no silent wrong transform). Conversion is validated against Madrid WGS84 bounds.
- **Caveat:** the official PDF “Descripción y estructura de los datos” was not machine-extractable in this environment (resource page exists; download returned HTML wrapper). Confirm CRS against the official PM location dataset/document before production activation. If evidence shows a different CRS, set `MADRID_TRAFFIC_SOURCE_CRS` and add a fixture test before ingesting.

## Data model
- `TrafficPoint` (domain): stable `id = madrid_pm:{idelem}`, sourceId=`idelem`, description/name, direction/pointType (parsed conservatively), intensity/occupancy/load/serviceLevel/saturationIntensity (nullable; **never coerced to 0**), `error` bool + `reliability` (`reliable|unreliable|unknown`), subarea/accessId, `originalX/originalY`, `geometry` GeoJSON Point (WGS84), `feedTimestamp` (parsed Europe/Madrid → UTC), `observedAt`, `freshness`, small `raw` subset.
- No full XML/raw snapshot stored. No historical snapshots.

## Ingestion (conservative)
- Service: `MadridTrafficIngestionService` (lock, 3 attempts with backoff, run/status recording).
- Upsert by `(source.name, sourceId)`; **no deletion** of points missing from a snapshot.
- Guards: non-empty/valid XML; rejects 0 parsed points; absolute `min_records` (default 500); relative guard vs previous successful count (<70% => error, no overwrite).
- `error=S` (or unknown marker) => `reliability=unreliable` / `error=true`; data kept but marked unreliable.

## API
- `GET /api/v1/traffic/points` (paginated; `limit<=500`): filters `q`, `reliability`, `service_level`/`level_min`/`level_max`, `has_error`, `bbox=minLon,minLat,maxLon,maxLat`.
- `GET /api/v1/traffic/points/{point_id}`.
- Source status surfaces through existing `/api/v1/status` and admin overview (when present).

## Config (defaults = disabled)
- `MADRID_TRAFFIC_ENABLED=false`
- `MADRID_TRAFFIC_POLL_INTERVAL_SECONDS=0`
- `MADRID_TRAFFIC_URL` default datos.madrid.es XML
- `MADRID_TRAFFIC_TIMEOUT_SECONDS=20`, `MADRID_TRAFFIC_MAX_BYTES=10485760`
- `MADRID_TRAFFIC_STALE_AFTER_SECONDS=900`
- `MADRID_TRAFFIC_SOURCE_CRS=EPSG:25830`
- `MADRID_TRAFFIC_MIN_RECORDS=500`

## Mongo impact (estimated, M0)
- ~4.9k docs * ~0.7–1 KB = ~3.5–5 MB data; 5 indexes small. One upsert run every 5–10 min only if manually enabled later; default disabled. No snapshot history. Compatible with Atlas M0 if polling stays conservative (>=300s) and no history is added.

## Limitations / before first supervised ingestion
- Confirm CRS with official PM location documentation (see caveat above).
- Confirm `nivelServicio/carga` scale mapping with official doc for UI semantics.
- Decide whether `(BUS/TACTICO/MICRO/AFOROS)` point types are shown by default or filtered.
- Run a **manual supervised one-shot ingestion** (explicit authorization) against a controlled target; verify count ~4903, coords land in Madrid, `error=S` marked unreliable.
- Do not enable polling until post-ingestion validation passes.
- No frontend/map layer in this phase.
