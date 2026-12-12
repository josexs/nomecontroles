# Data model (Phase 3)

> **Status:** incidents model implemented in code (Pydantic + in-memory repo + Mongo repo). MongoDB not provisioned/connected in this environment; Atlas M0 remains the target. Cameras/radars/routes collections not implemented.  
> **DB target:** MongoDB Atlas Free (M0) only.  
> **Principle:** store normalized, minimal, attributable records; no camera images; no unnecessary history.

## Design goals

- Feed the existing frontend (`apps/web/src/types/traffic.ts`) with minimal transformation.
- Preserve source provenance and freshness.
- Support geospatial queries (map/nearby) with 2dsphere indexes.
- Stay within Atlas M0 limits (storage, connections, indexes, throughput).
- Avoid duplication and unbounded growth.

## Common conventions

All stored documents should include (where applicable):

| Field | Type | Notes |
|---|---|---|
| `_id` | ObjectId | Mongo internal ID. |
| `sourceId` | string | Stable internal ID from source (e.g. DGT situationRecord id + type). |
| `source` | object | `{ name, kind: "official"|"demo"|"community", url?, licenseRef? }`. |
| `sourceKind` | string | Denormalized for filters. |
| `observedAt` | datetime | When Nomecontroles last observed the record in a successful feed fetch/parse (observation time). |
| `publishedAt` | datetime? | Source feed publication time (from source). |
| `updatedAt` | datetime? | Source record update/version time (from source). |
| `freshness` | string | Computed from `observedAt` vs stale threshold: `live|stale|unavailable|demo`. Indicates observation freshness, not independent confirmation of current validity. |
| `geometry` | GeoJSON | Point/LineString when coordinates exist. |
| `rawRef` | object? | Minimal reference for traceability (feed URL, record version). No full raw payload by default. |

**Do not store:** full raw XML payloads long-term, camera image binaries, user location history, secrets.

## Collections

### 1. `incidents`

Purpose: normalized traffic incidents for dashboard/map/routes.

| Field | Type | Required | Notes |
|---|---|---|---|
| `sourceId` | string | yes | Unique per source. Example: `dgt:sit:{situationId}:{recordId}`. |
| `road` | string | yes | e.g. `A-6`, `N-400`. |
| `title` | string | yes | Short human-readable summary. |
| `description` | string | no | Normalized description (may be empty). |
| `location` | string | yes | Human-readable location (km/province/municipality). |
| `province` | string | no | From source extension when available. |
| `autonomousCommunity` | string | no | Useful for coverage/debug. |
| `municipality` | string | no | Optional. |
| `direction` | string | no | e.g. `positive/negative/both/unknown` mapped. |
| `severity` | string | yes | `critical|moderate|minor|info` (mapped by rule). |
| `status` | string | yes | `active|cleared|scheduled`. |
| `category` | string | yes | `accident|works|congestion|closure|weather|restriction`. |
| `reportedAt` | datetime | no | Creation/start time. |
| `updatedAt` | datetime | yes | Record version/update time. |
| `clearedAt` | datetime | no | When validity ended / observed cleared. |
| `geometry` | GeoJSON Point/LineString | no | `from/to` coords -> LineString; single point -> Point. |
| `kmStart` | number | no | Parsed km. |
| `kmEnd` | number | no | Parsed km. |
| `source` | object | yes | Attribution/provenance. |
| `freshness` | string | yes | Read-time or materialized. |

Indexes:
- Unique: `{ source: 1, sourceId: 1 }`.
- Query: `{ status: 1, updatedAt: -1 }`.
- Query: `{ road: 1, status: 1, updatedAt: -1 }`.
- Query: `{ province: 1, updatedAt: -1 }`.
- Geo: `{ geometry: "2dsphere" }` (sparse).

Update strategy:
- Upsert by `(source.name/source key, sourceId)`.
- Do NOT mark missing active records as `cleared` by absence alone (no verifiable completeness proof in DATEX2 snapshot). Keep record; freshness becomes `stale` when `observedAt` ages past threshold.
- TTL/cleanup: optionally delete cleared incidents older than N days (e.g. 7-30 days) to protect M0.

Size estimate (rough): ~1-3 KB/doc. 2,000 active+recent docs ~= 2-6 MB data + indexes (comfortable for M0).

### 2. `cameras`

Purpose: camera catalogue + metadata for map/cameras page. Metadata only — no images.

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | string | yes | `dgtcam:{deviceId}` (namespaced). |
| `sourceId` | string | yes | DGT device id (stable). |
| `name` | string | yes | Derived label (`road · destination` or road). |
| `road` | string | yes | Road name. |
| `roadDestination` | string | no | Destination city as published. |
| `kilometerPoint` | float | no | Km point as published. |
| `province` | string | no | Province as published. |
| `direction` | string | no | Raw DATEX2 value (`positive\|negative\|both\|unknown`). |
| `status` | string | yes | Always `unknown` (feed provides no operational status). |
| `geometry` | GeoJSON Point | no | Validated lat/lon; devices without valid coords are skipped. |
| `source` | object | yes | Provenance (official). |
| `observedAt` | datetime | no | Nomecontroles observation time (freshness basis). |
| `lastUpdateAt` | datetime | no | Source `lastUpdateOfDeviceInformation`. |
| `freshness` | string | yes | live/stale/unavailable. |
| `raw` | object | no | Feed extras (e.g. device version). No image URLs. |

Indexes (Mongo):
- Unique: `{ source.name: 1, sourceId: 1 }`.
- Query: `{ road: 1, sourceId: 1 }`, `{ province: 1 }`.
- Geo: `{ geometry: "2dsphere" }` (sparse).

Update strategy:
- Upsert by `(source.name, sourceId)`; idempotent re-ingest.
- Do **not** store image bytes or image URLs. Never delete on absence.

Size estimate: a few thousand cameras max => small (well within M0).

### 3. `radars`

Purpose: officially published speed-control locations (not live enforcement).

| Field | Type | Required | Notes |
|---|---|---|---|
| `sourceId` | string | yes | Stable id derived from source record. |
| `road` | string | yes | Road. |
| `name` | string | yes | Display name. |
| `location` | string | yes | Human-readable location. |
| `province` | string | no | If available. |
| `type` | string | yes | `fixed|section|unknown` (mapped carefully). |
| `speedLimitKmh` | number | no | Only if official source provides it. |
| `direction` | string | no | If available. |
| `geometry` | GeoJSON Point/LineString | no | Section controls may be linear. |
| `publishedAt` | datetime | no | Source publication/update. |
| `source` | object | yes | Provenance. |
| `freshness` | string | yes | Usually stale-tolerant/static. |

Indexes:
- Unique: `{ source: 1, sourceId: 1 }`.
- Query: `{ road: 1 }`, `{ province: 1 }`, `{ type: 1 }`.
- Geo: `{ geometry: "2dsphere" }` (sparse).

Update strategy:
- Low frequency (daily/weekly/manual trigger). Small dataset.

### 4. `source_status`

Purpose: operational visibility for freshness and failures.

| Field | Type | Required | Notes |
|---|---|---|---|
| `sourceKey` | string | yes | e.g. `dgt_incidents_v37`. |
| `name` | string | yes | Human name. |
| `kind` | string | yes | official/demo. |
| `url` | string | yes | Feed URL. |
| `enabled` | bool | yes | Config flag. |
| `lastFetchAt` | datetime | no | Last attempt. |
| `lastSuccessAt` | datetime | no | Last successful parse/store. |
| `lastErrorAt` | datetime | no | Last failure. |
| `lastError` | string | no | Sanitized error summary. |
| `lastRecordCount` | int | no | Records seen. |
| `lastDurationMs` | int | no | Fetch+parse duration. |
| `staleAfterSeconds` | int | yes | Threshold for UI stale state. |

Indexes:
- Unique: `{ sourceKey: 1 }`.

### 5. `ingestion_runs` (optional, bounded)

Purpose: limited debug/history for ingestion.

| Field | Type | Notes |
|---|---|---|
| `sourceKey` | string | Source. |
| `startedAt` | datetime | Start. |
| `finishedAt` | datetime | End. |
| `ok` | bool | Result. |
| `recordsSeen` | int | Count. |
| `recordsUpserted` | int | Count. |
| `error` | string? | Sanitized. |

Indexes:
- `{ sourceKey: 1, startedAt: -1 }`.
- TTL optional: expire after 14-30 days.

Caution: keep bounded; logs can consume M0 quickly.

## GeoJSON

Use GeoJSON objects compatible with Mongo 2dsphere:
- Camera/radar point: `{ "type": "Point", "coordinates": [lon, lat] }`
- Linear incident/control: `{ "type": "LineString", "coordinates": [[lon,lat],[lon,lat]] }`

Always validate coordinate order `[longitude, latitude]`.

## Frontend contract mapping

| Frontend type | Backend source |
|---|---|
| `Incident` | `incidents` collection (normalized). Add API fields for coordinates and timestamps in ISO 8601. |
| `Camera` | `cameras` collection. `imageUrl` exposed only when policy allows. |
| `Radar` | `radars` collection. |
| `DataSource` | embedded `source` + `source_status` endpoint. |
| `FreshnessState` | computed from `lastSuccessAt/updatedAt/staleAfterSeconds`. |

## M0 safety rules

- No blobs/images in DB.
- No unbounded run logs (TTL or capped count).
- Few indexes, only query-backed.
- Pagination on all list endpoints.
- Avoid large `$in`/regex scans without indexes.
- Cache small read responses in-process (short TTL) to reduce DB reads.
