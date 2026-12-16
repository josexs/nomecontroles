# Data model (Phase 3 + lifecycle/retention)

> **Status:** incidents model implemented in code (Pydantic + in-memory repo + Mongo repo), including lifecycle fields, conservative merge, run traceability, lifecycle filters/sorting and retention purge. MongoDB Atlas M0 connected in development. Cameras catalogue (`cameras`), published speed controls (`speed_controls`), source status and ingestion runs (`ingestion_runs`) implemented.
> **DB target:** MongoDB Atlas Free (M0) only.
> **Principle:** store normalized, minimal, attributable records; no camera images; no unnecessary history. Never delete records; never infer resolution from absence.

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

Purpose: normalized traffic incidents for dashboard/map/routes/list.

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | string | yes | Namespaced `dgt:{safe sourceId}`; public identifier, stable. |
| `sourceId` | string | yes | Stable per source. Example: `sit:{situationId}:{recordId}`. Dedup key with `source.name`. |
| `road` | string | yes | e.g. `A-6`, `N-400` (`UNKNOWN` when the feed provides none). |
| `title` | string | yes | Short human-readable summary. |
| `description` | string | no | Normalized description (may be empty). |
| `location` | string | yes | Human-readable location (km/province/municipality). |
| `province` | string | no | From source extension when available. |
| `autonomousCommunity` | string | no | Useful for coverage/debug. |
| `municipality` | string | no | Optional. |
| `direction` | string | no | e.g. `positive/negative/both/unknown` mapped. |
| `severity` | string | yes | `critical\|moderate\|minor\|info\|unknown` (mapped by rule). |
| `status` | string | yes | Feed validity mapped: `active\|cleared\|scheduled\|unknown`. In practice always `active` today. |
| `category` | string | yes | `accident\|works\|congestion\|closure\|weather\|restriction\|obstruction\|other\|unknown`. |
| `reportedAt` | datetime | no | Source creation/start time (approximate first-seen fallback for display, never a confirmed observation). |
| `updatedAt` | datetime | no | Source record version time. Monotonic on write; frozen when the feed repeats the same version. Not an observation clock. |
| `startAt` / `endAt` | datetime | no | Source validity window. A past `endAt` is displayed as "fin previsto superado", never treated as proof of resolution. |
| `geometry` | GeoJSON Point/LineString | no | Validated before replacing a stored geometry; never cleared by absence. |
| `laneInfo` | string | no | Optional lane detail. |
| `source` | object | yes | Attribution/provenance (`{name, kind, url}`). |
| `observedAt` | datetime | no | **Last** observation by Nomecontroles (overwritten on every valid re-observation; never rewound). Freshness basis. |
| `firstSeenAt` | datetime | no | **First** observation by Nomecontroles. Set on insert only, never overwritten, never backfilled (old records keep it absent). |
| `resolvedAt` | datetime | no | Explicit confirmation of resolution only. Never set by absence, staleness or `endAt`. |
| `lastRunId` | string | no | Id of the last ingestion run that observed the record (traceability with `ingestion_runs`). |
| `freshness` | string | yes | Computed on read from `observedAt` (300 s threshold): `live\|stale\|unavailable\|demo`. Observation freshness, not independent confirmation of validity. |
| `lifecycle` | string | no | Derived on read, never persisted: `current\|unseen\|resolved\|historic` (see below). |
| `raw` | object | no | Feed extras (record/version/cause details). Deep-merged on re-observation, never wiped. No image URLs. |

`lifecycle` (derived per request from `status`/`observedAt`/`resolvedAt`, single timestamp, unified freshness threshold):
- `current`: `status == "active"` and `observedAt` within the freshness window (default 1200 s = 20 min, `DGT_INCIDENTS_STALE_AFTER_SECONDS`). Scheduled/unknown are **not** current.
- `unseen`: not `current` and not explicitly resolved (stale active, not observed recently, or observed recently as `scheduled`/`unknown`).
- `resolved`: `resolvedAt` set (explicit confirmation only; absence from feed never sets it).

No permanent `historic` state. `endAt` in the past does **not** imply resolution. `stale` (display freshness) must not be confused with resolution. Operational views default to `current`; `unseen`/`resolved` are secondary/temporary states until retention purge.

Retention/purge (controlled job, not TTL): `unseen` records older than 48h since last valid `observedAt` and `resolved` records older than 48h since `resolvedAt` are purged in batches. Current records are never purged. Legacy records without a safe age (`observedAt`/`resolvedAt` missing) are never purged. Purge skips when source last run is unsafe/error. Dry-run supported (`INCIDENT_PURGE_DRY_RUN=true`).

Indexes (unchanged):
- Unique: `{ source.name: 1, sourceId: 1 }` (dedup key; also the public `id` basis).
- Query: `{ status: 1, updatedAt: -1 }`.
- Query: `{ road: 1, status: 1, updatedAt: -1 }`.
- Query: `{ province: 1, updatedAt: -1 }`.
- Geo: `{ geometry: "2dsphere" }` (sparse).

Update strategy (conservative merge, T2):
- Upsert by `(source.name, sourceId)`; `firstSeenAt` set on insert only (`$setOnInsert` semantics, mirrored in memory).
- Re-observations merge field-by-field: informative values win; `None`/`""`/`"unknown"` never overwrite; `observedAt`/`updatedAt` never rewind; valid geometries are never replaced by missing/invalid ones; `raw` merges recursively.
- Do NOT mark missing records as `cleared` by absence alone (no verifiable completeness proof in DATEX2 snapshots). Keep every record; unmatched records age to `unseen`.
- No deletion, no TTL cleanup, no backfills, no mass migrations.
- Stable read order: `observedAt DESC` (default, `id ASC` tiebreak) or legacy `updatedAt DESC`.

Size estimate (rough): ~1-3 KB/doc. Atlas currently holds ~16k incidents (accumulated, mostly `unseen`); thousands of extra historical docs fit M0.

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

### 3. `speed_controls` (published radars catalogue)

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
- Unique: `{ source.name: 1, sourceId: 1 }`.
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
| `lastAttemptAt` | datetime | no | Last attempt. |
| `lastSuccessAt` | datetime | no | Last successful parse/store. `lastSuccessAt` survives failures (feeds errors preserve it). |
| `lastErrorAt` | datetime | no | Last failure. |
| `lastError` | string | no | Sanitized error summary. |
| `lastRecordCount` | int | no | Records seen. |
| `lastDurationMs` | int | no | Fetch+parse duration. |
| `lastRunStatus` | string | no | `ok\|error` of the last execution. |
| `staleAfterSeconds` | int | yes | Threshold for UI stale state (incidents: 300; cameras: 7200; radars: 172800). |

Indexes:
- Unique: `{ sourceKey: 1 }`.

### 5. `ingestion_runs`

Purpose: persisted history of ingestion executions (admin operations).

| Field | Type | Notes |
|---|---|---|
| `id` | string | Run id (uuid hex). Generated by the manual-trigger endpoint and handed to the service, so the run and the observed incidents share the identifier by construction. |
| `sourceKey` / `sourceName` | string | Source. |
| `trigger` | string | `scheduled` (loops/CLI) or `manual` (admin or `X-Admin-Key` trigger). |
| `startedAt` / `finishedAt` | datetime | Start/end. A run is recorded as `running` at start and updated only when it really finishes. |
| `durationMs` | int | Duration. |
| `status` | string | `running \| ok \| error`. No partial state: services are all-or-nothing per execution. |
| `recordsProcessed` / `recordsInserted` / `recordsUpdated` | int | Counters (no skipped counter: adapters do not report skips). |
| `error` | string? | Sanitized error code (never raw messages/URLs). |

Indexes:
- Unique: `{ id: 1 }`.
- `{ sourceKey: 1, startedAt: -1 }`, `{ status: 1, startedAt: -1 }`.

Retention: no TTL, no cleanup. Runs accumulate only when ingestions actually execute (loops are operator-controlled; manual runs are explicit), so growth follows real usage.

## GeoJSON

Use GeoJSON objects compatible with Mongo 2dsphere:
- Camera/radar point: `{ "type": "Point", "coordinates": [lon, lat] }`
- Linear incident/control: `{ "type": "LineString", "coordinates": [[lon,lat],[lon,lat]] }`

Always validate coordinate order `[longitude, latitude]`.

## Frontend contract mapping

| Frontend type | Backend source |
|---|---|
| `Incident` | `incidents` collection (normalized). Add API fields for coordinates and timestamps in ISO 8601. `lifecycle` derived per request; `firstSeenAt`/`resolvedAt`/`lastRunId` exposed when present (absent on pre-lifecycle records, never backfilled). |
| `Camera` | `cameras` collection. `imageUrl` exposed only when policy allows. |
| `Radar` | `radars` collection. |
| `DataSource` | embedded `source` + `source_status` endpoint. |
| `FreshnessState` | computed from `lastSuccessAt/updatedAt/staleAfterSeconds`. |

## M0 safety rules

- No blobs/images in DB.
- No unbounded run logs: runs exist only for executed ingestions (no auto-polling by default); no TTL needed at current volume.
- Few indexes, only query-backed (`id` tiebreak on incident reads needs no new index).
- Pagination on all list endpoints.
- Avoid large `$in`/regex scans without indexes.
- Short in-process cache for hot reads (e.g. status/incidents summary) to reduce DB reads.
