# API contract (Phase 3)

> **Status:** partially implemented (local dev). Implemented endpoints: `GET /health`, `GET /api/v1/status`, `GET /api/v1/incidents`, `GET /api/v1/incidents/{id}`, `POST /api/v1/admin/ingest/dgt-incidents` (dev/manual). Routes/cameras/radars/AI not implemented.  
> **Base path:** `/api/v1`  
> **Format:** JSON (UTF-8), ISO 8601 timestamps with timezone.  
> **Principle:** read-only public endpoints for MVP; deterministic responses; explicit freshness/source metadata.

## Conventions

### Success envelope

```json
{
  "data": {},
  "meta": {
    "source": "nomecontroles-api",
    "generatedAt": "2026-12-11T20:36:50Z"
  }
}
```

Lists use:

```json
{
  "data": [],
  "meta": {
    "total": 120,
    "limit": 20,
    "offset": 0,
    "generatedAt": "2026-12-11T20:36:50Z"
  }
}
```

### Error envelope

```json
{
  "error": {
    "code": "invalid_parameter",
    "message": "Human-readable message",
    "details": {}
  }
}
```

Status codes: `200`, `400`, `404`, `422`, `429`, `500`, `503`.

### Common query params (lists)

- `limit` (int, default 20, max 100)
- `offset` (int, default 0)
- `sort` (endpoint-specific)
- `q` (string, max 100 chars): free-text search, case-insensitive substring over endpoint-specific fields (incidents: road/title/description/location/province/municipality; cameras: name/road/roadDestination/province; speed-controls: name/road/province). Blank `q` means no filter. Regex metacharacters match literally and overlong `q` is rejected with `422`.

### Freshness / timestamps fields

Every time-sensitive object should expose:
- `source`: `{ name, kind, url? }`
- `reportedAt`: source-reported start/creation time when available (or null).
- `updatedAt`: source record update/version time when available (or null).
- `observedAt`: when Nomecontroles last observed this record in a successful feed fetch/parse (or null). **Not** the DGT's own modification timestamp.
- `freshness`: `live | stale | unavailable | demo` = age of Nomecontroles' last observation (`observedAt`) vs stale threshold. It is **not** independent confirmation that the incident is still active/valid on the road.

Stale thresholds are per source and follow the source publication cadence (configurable per environment):
- Incidents (`DGT_INCIDENTS_STALE_AFTER_SECONDS`, default `300`): the SituationPublication feed refreshes roughly every minute.
- Cameras (`DGT_CAMERAS_STALE_AFTER_SECONDS`, default `7200` = 2h): the DevicePublication catalogue refreshes roughly hourly. Freshness here describes catalogue observation age — **not** whether an individual camera is operational (the feed provides no operational status; camera `status` stays `unknown`).
- A failed ingestion never refreshes `observedAt`: the previous successful observation (and its `lastSuccessAt`) is preserved, so records age into `stale` honestly instead of appearing freshly confirmed.

Source status uses:
- `lastSuccessAt`: last successful feed download+parse by Nomecontroles.
- `lastErrorAt`/`lastError`: last failed attempt (sanitized).

## Endpoints

### 1. Health / status

`GET /api/v1/status`

Purpose: service health and data freshness summary.

Response:
```json
{
  "data": {
    "status": "ok",
    "version": "0.1.0",
    "time": "2026-12-11T20:36:50Z",
    "sources": [
      {
        "sourceKey": "dgt_incidents_v37",
        "name": "DGT Incidents DATEX2 v3.7",
        "kind": "official",
        "enabled": true,
        "lastSuccessAt": "2026-12-11T20:36:40Z",
        "lastErrorAt": null,
        "lastRecordCount": 842,
        "freshness": "live"
      }
    ]
  }
}
```

### 2. Incidents

`GET /api/v1/incidents`

Query params:
- `road` (string, e.g. `A-6`)
- `province` (string)
- `category` (`accident|works|congestion|closure|weather|restriction`)
- `severity` (`critical|moderate|minor|info`)
- `status` (`active|cleared|scheduled`)
- `bbox` (`minLon,minLat,maxLon,maxLat`) — optional geo filter
- `near` (`lon,lat`) + `radiusKm` (max limited) — optional
- `updatedSince` (ISO 8601)
- `limit`, `offset`

Response item (maps to frontend `Incident` plus useful fields):
```json
{
  "id": "dgt:sit:2816645:18811074",
  "road": "N-400",
  "title": "Obras: carriles estrechos",
  "description": "Mantenimiento de carretera. Carriles estrechos.",
  "location": "Ontígola (Toledo), km 37.1-37.3",
  "province": "Toledo",
  "municipality": "Ontígola",
  "autonomousCommunity": "Castilla - La Mancha",
  "direction": "both",
  "severity": "minor",
  "status": "active",
  "category": "works",
  "reportedAt": "2025-12-12T08:05:19+01:00",
  "updatedAt": "2025-12-12T08:11:34+01:00",
  "geometry": {
    "type": "LineString",
    "coordinates": [[-3.6074991, 39.993732], [-3.6054852, 39.994446]]
  },
  "source": {
    "name": "DGT (NAP DATEX2 v3.7)",
    "kind": "official",
    "url": "https://nap.dgt.es/en/dataset/incidencias-dgt-datex2-v3-7"
  },
  "observedAt": "2026-12-11T20:36:40Z",
  "freshness": "live"
}
```

`GET /api/v1/incidents/{id}`

Returns one incident or `404`.

### 3. Cameras

`GET /api/v1/cameras`

Query params:
- `road` (exact, case-insensitive)
- `province` (exact, case-insensitive)
- `limit` (1–100, default 20), `offset` (default 0)

Response item (metadata only — no image fields are exposed):
```json
{
  "id": "dgtcam:176130",
  "sourceId": "176130",
  "name": "A-62 · BURGOS",
  "road": "A-62",
  "roadDestination": "BURGOS",
  "kilometerPoint": 25.3,
  "province": "BURGOS",
  "direction": "negative",
  "status": "unknown",
  "geometry": { "type": "Point", "coordinates": [-3.9403, 42.2624] },
  "source": {
    "name": "DGT (NAP DATEX2 v3.7 cameras)",
    "kind": "official",
    "url": "https://nap.dgt.es/en/dataset/camaras-dgt-datex2-v3-7"
  },
  "observedAt": "2026-12-12T10:00:00Z",
  "lastUpdateAt": "2025-10-28T14:19:42+01:00",
  "freshness": "live"
}
```

Notes:
- `direction` is the raw DATEX2 value (`positive|negative|both|unknown`); the frontend maps it to display labels.
- `status` is always `unknown`: the DevicePublication feed carries no per-device operational status. It is **not** inferred from image availability.
- No image URL is stored or returned. The feed's `fse:deviceUrl` is deliberately ignored (see docs/DATA-SOURCES.md §2.2): hotlinking/caching/redistributing camera images is not validated.
- `lastUpdateAt` is the source timestamp; `observedAt` is Nomecontroles' observation time (freshness basis). They must not be confused.
- A missing camera in a later fetch is never deleted (same conservative integrity policy as incidents).

`GET /api/v1/cameras/{id}`

Returns one camera (`404` with `not_found` when absent).

`POST /api/v1/admin/ingest/dgt-cameras`

Manual trigger (same auth/disabled-by-default rules as the incidents trigger). Runs the camera ingestion inside the API process.

### 4. Published speed controls (implemented)

`GET /api/v1/speed-controls`

Query params:
- `road`
- `province`
- `kind` (`fixed|section`; anything else → `422`, never silently ignored)
- `limit`, `offset`

Response item (implemented contract):
```json
{
  "id": "dgrad:GUID_CVM_161274",
  "sourceId": "GUID_CVM_161274",
  "kind": "section",
  "name": "Z-40 · tramo km 26,6–29,7",
  "road": "Z-40",
  "kilometerPoint": 26.6,
  "kilometerPointEnd": 29.7,
  "province": "Zaragoza",
  "provinceIne": "50",
  "direction": "sentido Madrid",
  "speedLimitKmh": null,
  "geometry": {
    "type": "LineString",
    "coordinates": [[-0.915697, 41.6088], [-0.9496, 41.6192]]
  },
  "source": {
    "name": "DGT (NAP DATEX2 radares fijos y tramos)",
    "kind": "official",
    "url": "https://nap.dgt.es/en/dataset/radares-fijos-dgt"
  },
  "observedAt": "2026-12-13T10:00:00Z",
  "feedPublicationTime": "2025-12-18T09:56:52+01:00",
  "freshness": "live"
}
```

Semantics (implemented, honest by design):
- `kind` is `fixed` for published cinemometer cabins (`CabinasCinemometro`, Point) or `section` for average-speed controlled stretches (`CinemometrosVelocidadMedia`, LineString). A `fixed` record is a *published cabin*, not proof of an installed or active radar.
- `speedLimitKmh` is always `null`: the DGT feed publishes no speed limits and Nomecontroles never invents them.
- `feedPublicationTime` is the DGT snapshot timestamp (currently old: 2025-12-18); `observedAt` is our own observation time (freshness basis). Proximity search (`Cerca de mí`) runs client-side on the loaded catalogue; there is no server-side `bbox`/`near` filter.

`GET /api/v1/speed-controls/{id}`

Returns one published control (`404` with `not_found` when absent).

### 4b. Routing and geocoding (keyless dev providers)

`GET /api/v1/geocode`

Photon-backed locality search (Spain-biased).

Query params:
- `q` (required, 1–200 chars)
- `limit` (default 5, max 10)

Response item: `{ id, name, detail, lat, lon, kind, source }` where `kind` is `locality | road | area | place`. Provider failures surface as sanitized `502` (never raw provider messages). `source.kind` is `demo`: Photon/OSRM are third-party calculation services, never official DGT traffic sources (DGT incidents/cameras/speed-controls keep `official`).

`GET /api/v1/routes`

OSRM-backed driving route between two coordinates.

Query params: `from_lon`, `from_lat`, `to_lon`, `to_lat` (ranges validated; identical points rejected with `400`).

Response: `{ distanceM, durationS, geometry: LineString GeoJSON, waypoints, source }`. Distance/duration are provider driving estimates, not official measurements. Geometry is validated (finite, in-range, ≥ 2 points) before serving; provider failures surface as sanitized `502`.

`POST /api/v1/admin/ingest/dgt-radars`

Manual trigger (same auth/disabled-by-default rules as the other triggers). Runs the radar ingestion inside the API process.

### 5. Sources status

`GET /api/v1/sources/status`

Returns source health/freshness for UI indicators.

### 6. Routes (future, proposed)

Not implemented. Proposed minimal contract:

`POST /api/v1/routes/summary`

Request:
```json
{
  "origin": { "query": "Madrid" },
  "destination": { "query": "Valencia" },
  "departureAt": null
}
```

Response should include:
- normalized origin/destination (geocoded)
- route geometry/summary (if routing provider enabled)
- related incidents (from internal incidents data)
- source/freshness metadata per component
- explicit `unavailable` states when geocoding/routing not configured

No geocoding/routing provider is enabled in this phase.

### 7. Nome AI tools (internal, future)

No public AI chat endpoint in MVP. Internal read-only tool functions (server-side):

- `search_incidents(road?, province?, bbox?, near?, severity?, status?, limit?)`
- `get_incident(id)`
- `list_cameras(road?, province?, bbox?, near?, limit?)`
- `list_radars(road?, province?, bbox?, limit?)`
- `get_source_status()`
- `summarize_route_context(origin, destination)` (only when route/geocode data available)

Rules:
- Tools return structured data with source/freshness.
- AI layer must not fabricate missing fields.
- AI layer must disclose stale/unavailable data.

## Security / operations (proposed)

- CORS allowlist for known frontend origins only.
- Strict query validation (Pydantic), max `limit`, max bbox/radius.
- Basic in-process rate limiting (token bucket) per IP for public endpoints.
- Timeouts on upstream source fetches.
- No secrets in responses/logs.
- No user accounts required for read-only MVP.


## Freshness semantics
- `observedAt` = last time Nomecontroles observed the record in a successful DGT feed fetch/parse (observation time, not DGT modification time).
- `reportedAt` / `updatedAt` = timestamps provided by DGT/DATEX2 when present (source timestamps).
- Incident `freshness` is computed from `observedAt` vs stale threshold (`live/stale/unavailable`). It indicates observation freshness, **not** independent confirmation the incident remains active.
- Source `freshness` is computed from `lastSuccessAt` (last successful feed download+parse).
- A successful feed fetch does NOT mean every stored incident is still current, and does NOT prove feed completeness.
- Missing incidents are not auto-closed because DATEX2 payload does not provide verifiable completeness proof.
- If DGT publication timestamps become old, the source/observation timestamps can still show when Nomecontroles last fetched; the UI/backend must not present old observations as live.
