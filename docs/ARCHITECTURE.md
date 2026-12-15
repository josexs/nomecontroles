# Architecture

## Status
Phase 1 frontend foundation implemented. Phase 2 data-source research and backend architecture design documented (no backend implemented yet). This document does not describe a deployed environment or disclose private infrastructure.

## Phase 1 — implemented (frontend)

A Next.js web application in `apps/web/` with App Router, React and TypeScript.

### Routes

- `/` — Dashboard (server-rendered).
- `/mapa` — Interactive map (MapLibre GL JS, client component loaded dynamically).
- `/camaras` — Camera catalogue with search/filters via URL query params (server-rendered).
- `/buscar` — Global text search across incidents, cameras and published speed controls (server shell + live client search with debounce/abort).
- `/incidencias` (+ `/incidencias/[id]`) — Incident list with lifecycle filter/badges and dates, plus detail view (server-rendered, paginated).
- `/rutas` — Real road routes: locality autocomplete, OSRM driving geometry, DGT corridor context (server shell + dedicated map).
- `/controles` — Published speed-control catalogue (server-rendered).
- `/nome-ai` — Conversational UI (client component, no AI provider connected).

### Frontend structure

```text
apps/web/src/
├── app/                 # Routes, layout, metadata, robots.ts, sitemap.ts, manifest.ts
├── components/
│   ├── layout/          # AppShell, GlobalSearch
│   ├── navigation/      # SidebarNav, BottomNav (client, active-route aware)
│   └── ui/              # Reusable UI: panels, status badges, demo banner
├── features/            # Domain views: dashboard, map, cameras, routes, nome-ai
├── data/                # Synthetic demo fixtures (typed)
├── lib/                 # site config, small utilities
└── types/               # Domain types
```

### Rendering strategy (applied)

- Server Components by default.
- Client Components only for real interactivity:
  - `MapView` (MapLibre GL JS, browser APIs) loaded with `next/dynamic` + `ssr: false`.
  - `NomeAiView` (local chat interaction state).
  - Navigation active-state components (`usePathname`).
- Pages export per-route metadata (title, description, Open Graph, canonical).
- `sitemap.ts` and `robots.ts` are provided.
- Primary content of indexable pages is rendered on the server.

### Map integration

- Uses `maplibre-gl` directly.
- Style URL comes from `NEXT_PUBLIC_MAP_STYLE_URL` when configured.
- Fallback: OpenFreeMap "dark" style (`https://tiles.openfreemap.org/styles/dark`) with no API key and on-map attribution (© OpenStreetMap contributors © OpenMapTiles © OpenFreeMap); overridable via `NEXT_PUBLIC_MAP_STYLE_URL`.
- The final tile/style provider must be reviewed for terms/licence/cost before production use.

### Operational map with real data (`/mapa`)

- SSR seeds the page with the live catalogue (`loadAllIncidentsForMap`, `loadAllCameras`); the client keeps it fresh with `useLiveMapData` (single status poll every 90 s, per-source reload only when `lastSuccessAt` moves; cameras effectively hourly). No new backend endpoints; no direct MongoDB access from the browser.
- Points render through clustered GeoJSON sources (MapLibre `cluster: true`); the map instance is created once and refreshed via `setData`, never rebuilt. Incidents color by severity (unknown → gray); `unseen` incidents render dimmed (same 0.45 opacity as legacy `stale`), `resolved` gray at 0.7 and `historic` gray at 0.35 — always visible and clickable, never hidden; records without lifecycle fall back to the freshness rule. Detail panels show a lifecycle badge plus first/resolved observation dates. Cameras info-blue. No images load until a camera is selected (lazy `CameraImage` with placeholder/error fallback; direct DGT hotlink, never proxied or stored).
- Filters (incident type/province/road/freshness, camera province/road) apply to markers and counts; records without geometry stay available via `/incidencias`.
- Selection survives refreshes while the record exists; network errors keep last-good data with an explicit warning.

### Geolocation and nearby ("Cerca de mí")

- On-demand browser Geolocation only (never on entry, no tracking): a floating control requests the position, centers the map (zoom ≥ 12) and shows a distinct user dot + accuracy disc. Re-tapping recenters. States: idle/requesting/available/denied/unavailable.
- Radius selector (1/5/10/25/50 km) + proximity toggle: narrows markers, counts and a distance-sorted nearby list (incident/camera rows reuse the existing selection + detail panel). Combines with all active filters. Incidents without valid geometry are never assigned a distance.
- Distances use Haversine on real coordinates; incident LineStrings use the representative midpoint from `incident-geo.ts`.
- "Mi zona" fallback without GPS permission: pick a province; the center is the mean of that province's real camera positions, explicitly labeled approximate — no geocoding service, no invented localities.
- Privacy by design, stated precisely: GPS coordinates are kept only temporarily in browser (React) memory for the session. They are never sent to our API, never persistently stored (no MongoDB/localStorage/cookies/IndexedDB), never logged, never placed in URLs, never used for analytics (the app ships no analytics or trackers). The map instance is created once; position updates flow through GeoJSON `setData`.
- Tile-provider caveat (disclosed in the UI next to the locate control, deliberately generic): rendering the map inherently fetches cartography for the visible area, so whichever hosts serve the configured style's tiles/glyphs/sprites (default style: OpenFreeMap; override via `NEXT_PUBLIC_MAP_STYLE_URL`) receive requests from which the approximate viewed zone can be inferred. The style JSON host does not necessarily serve the tiles, so no host is named as the confirmed recipient. Exact GPS coordinates are never shared.
- Third parties that receive browser requests and what they can see:
  - Cartography hosts (default style served from `tiles.openfreemap.org`, or the style configured via `NEXT_PUBLIC_MAP_STYLE_URL`): a MapLibre style may reference tile/glyph/sprite sources on other domains, so the style host does not necessarily receive the tile requests. Whichever hosts serve the visible viewport's resources see those requests → approximate viewed zone. No coordinates are sent explicitly.
  - `etraffic.dgt.es`: camera still images, only when the user opens a camera with `imageUrl` → which fixed camera was viewed, never the user's position.
  - Our API (`API_BASE_URL`): user-typed filters (road/province), status/catalogue queries. Nearby filtering runs client-side, so GPS coordinates are never included.
  - Attribution links (OpenStreetMap/OpenMapTiles/OpenFreeMap): only contacted if the user clicks them.
- Limitations: browser permission model (HTTPS/localhost), GPS accuracy varies indoors, zone centers are data-derived approximations.

## Phase 3 — implemented (backend incidents, local dev)

Implemented in `apps/api/` (no deployment):

- FastAPI app (`nomecontroles_api.api.app:create_app`)
- DGT DATEX2 v3.7 incidents adapter (`DGTDatex2IncidentAdapter`) with HTTP timeout, max-size guard, defused XML parsing (XXE-safe) and conservative normalization.
- DGT DATEX2 v3.7 cameras adapter (`DGTCameraAdapter`) with the same guards; metadata only, plus `imageUrl` as direct DGT hotlink metadata (never downloaded/stored/proxied).
- Domain model for incidents + source status/freshness + lifecycle (`current|unseen|resolved|historic`, derived on read).
- Repositories:
  - In-memory (default when `MONGODB_URI` is empty; used by tests/local dev).
  - MongoDB (pymongo) with unique index `(source.name, sourceId)`, query indexes and sparse 2dsphere geo index.
  - Shared conservative merge (`repositories/merge.py`, identical semantics in both backends): `firstSeenAt` set on insert only, monotonic `observedAt`/`updatedAt`, no informative-field loss, geometry validation, recursive `raw` merge, `lastRunId` pass-through.
- Ingestion service:
  - one-shot mode (`python -m nomecontroles_api.ingest --once`)
  - periodic loop (`--loop --interval 90`) when explicitly enabled; automatic API schedulers are disabled by default (all `DGT_*_POLL_INTERVAL_SECONDS` default to `0` = manual-only; opt in per source with an explicit positive interval, whose first cycle runs immediately at startup)
  - in-process lock (no concurrent runs)
  - limited retries (3 attempts total)
  - source status persisted/updated on success and failure
  - no data deletion on fetch failure
  - conservative integrity policy: incidents missing from a feed are NOT auto-cleared (DATEX2 snapshot has no verifiable completeness marker); they become `unseen` (displayed dimmed via `stale` freshness) by `observedAt` age, never `resolved`
  - incident freshness is computed from `observedAt` (Nomecontroles observation time), not from source update time and not as proof of current validity
  - each execution records an `ingestion_runs` entry (`running` → `ok`/`error`) and stamps its run id on every observed incident (`lastRunId`); the admin manual trigger reuses that same id (never a stale run)
- API endpoints:
  - `GET /health`
  - `GET /api/v1/status`
  - `GET /api/v1/incidents` (filters: `road`, `province`, `category`, `severity`, `status`, `q`, `lifecycle`, `observed_after/before`, `resolved`; `sort=observed|updated`, default `observedAt DESC` with stable `id` tiebreak; paginated with filtered totals)
  - `GET /api/v1/incidents/{id}`
- API endpoints (cameras, Phase 5):
  - `GET /api/v1/cameras` (filters: `road`, `province`; `limit` 1–100, `offset`)
  - `GET /api/v1/cameras/{id}`
  - `POST /api/v1/admin/ingest/dgt_cameras_v37` (manual, session admin, gated by `ADMIN_INGEST_ENABLED`)
- Camera ingestion (`CameraIngestionService`, independent from incidents):
  - one-shot (`python -m nomecontroles_api.ingest --once --cameras`) / loop (`--loop --cameras`) — disabled by default (`DGT_CAMERAS_POLL_INTERVAL_SECONDS=0`)
  - same conservative integrity policy: cameras missing from a fetch are never deleted; only observed devices are upserted idempotently by `(source.name, sourceId)`
  - images never fetched, stored, proxied or exposed (metadata only)
- Published speed controls (`SpeedControl`, DGT radars catalogue):
  - DGT DATEX2 v1.0 `PredefinedLocationsPublication` adapter (`DGTRadarAdapter`, source `dgt_radars_v1`) with the same HTTP guards; two device sets mapped explicitly: `CabinasCinemometro` → `fixed` (Point), `CinemometrosVelocidadMedia` → `section` (LineString from→to).
  - Honesty rules: fixed = published cabin (not proof of an installed/active radar); no speed limits in the feed, so `speedLimitKmh` is always null; kilometre points from `referencePointDistance` (m/1000); provinces from the static INE code table (unmapped → null, never invented); unknown sets / records without road+geometry are skipped and counted.
  - Repositories: in-memory + MongoDB collection `speed_controls` (same index pattern + sparse 2dsphere geo index).
  - Ingestion (`RadarIngestionService`, independent loop): one-shot (`--once --radars`) / loop (`--loop --radars`); manual-only by default (`DGT_RADARS_POLL_INTERVAL_SECONDS=0`; opt in, e.g. daily `86400`, since the catalogue changes rarely), stale threshold 48h (`DGT_RADARS_STALE_AFTER_SECONDS=172800`); same conservative no-delete policy.
  - API: `GET /api/v1/speed-controls` (filters: `road`, `province`, `kind=fixed|section`; `limit` 1–100, `offset`), `GET /api/v1/speed-controls/{id}`, `POST /api/v1/admin/ingest/dgt_radars_v1` (manual, session admin).
  - Frontend: clustered map layer with per-kind colors/markers, kind/province/road filters, detail panel with honest caveats, nearby integration, `/controles` catalogue + nav entry, dashboard live section. No fixtures: without backend the catalogue is empty, never invented.

Not implemented: Nome AI, deployment, real-data publication.

## Real road routes (`/rutas`)

No new architecture: the same FastAPI app exposes two provider-backed read endpoints, and the frontend reuses the existing DGT catalogues for corridor context.

- Providers (keyless, low-volume dev use; documented in `docs/DATA-SOURCES.md` §5 with self-host paths):
  - Geocoding: `PhotonGeocoder` → `GET /api/v1/geocode?q=&limit=` (places with id/name/detail/lat/lon/kind, Spain bbox bias). Frontend autocomplete (debounced, AbortSignal).
  - Routing: `OSRMRouter` → `GET /api/v1/routes?from_lon&from_lat&to_lon&to_lat` (driving profile, validated GeoJSON LineString, distanceM/durationS estimates). Provider errors map to sanitized `502` (no URLs/credentials leak); invalid input to `400`/`422`.
  - Env override (no secrets, plain base URLs): `ROUTING_PHOTON_URL`, `ROUTING_OSRM_URL` + timeouts — see `apps/api/.env.example`.
- Frontend (`features/routes/routes-view.tsx`): locality pickers, swap, real geometry on a dedicated MapLibre instance (route line + corridor layers, click-to-select, fitBounds, fly-to), corridor lists computed spatially (`lib/route-geo.ts`: point-to-segment distance over route vertices, 5 km default half-width, bbox prefilter; records without valid coordinates excluded).
- Honesty rules: the route is a provider calculation (estimate, not official); proximity ≠ on-carriageway ≠ blocked; cameras keep unknown status; controls are published-only. No personal locations persisted (places live in component state).
- No images, no tracking, no new paid services; `/mapa`, `/buscar`, `/camaras`, `/controles` and dashboard untouched.

## Phase 2 — proposed (backend, not implemented)

### Target layout

```text
nomecontroles/
├── apps/
│   ├── web/                  # Next.js (existing)
│   └── api/                  # FastAPI (future)
├── docs/
└── README.md
```

No `apps/api/` is created in this phase.

### Backend responsibilities

1. Ingest external approved data sources.
2. Normalize and validate records.
3. Persist normalized data in MongoDB Atlas Free (M0).
4. Expose read-only REST API for the frontend and future Nome AI tools.

### Ingestion flow

```text
Approved source
  -> source adapter (per source)
  -> fetch (timeout, retries, bounded)
  -> parse/validate (schema + field checks)
  -> normalize to internal domain model
  -> dedupe/upsert (source key + sourceId)
  -> MongoDB (Atlas M0)
  -> FastAPI read API
  -> Next.js UI
```

### Source adapter design (simple)

One small adapter per source, same interface:

- `source_key`
- `fetch()` (HTTP pull, timeout)
- `parse(raw)` -> iterable normalized records
- `upsert(records, db)` -> counts/errors

Initial planned adapters (only after legal/technical clearance):
- `dgt_incidents_v37` (DATEX2 v3.7 SituationPublication)
- `dgt_cameras_v37` (DATEX2 v3.7 DevicePublication)
- `dgt_radars_fixed` (DATEX2 PredefinedLocationsPublication) — only after schema/legal review

No plugin framework. No dynamic loading.

### Scheduling (no Redis, no external scheduler service)

Preferred MVP approach:
- A simple Python scheduler process/command (`python -m app.ingest --loop`) inside `apps/api` using `asyncio`/`APScheduler`-style loop logic or a minimal built-in loop.
- Alternatively system cron/launchd/container cron in deployment calling a one-shot ingest command.

Rules (all opt-in; the shipped default is manual-only, `0/0/0`, so no periodic task runs unless explicitly enabled):
- One job per source with an explicitly configured fixed interval (e.g. incidents 60-120s, cameras 5-15 min, radars daily/weekly) — only when that source is opted in.
- In-process lock to prevent overlapping runs.
- Per-source timeout and bounded retries (e.g. 2 retries with backoff).
- Record last success/error in `source_status`.
- Keep ingestion independent per source (one failing source must not block others).

**Caution:** background tasks inside FastAPI request process are acceptable only for very small MVPs; prefer a separate worker command/process in the same codebase for clarity.

### MongoDB Atlas M0 constraints

- Use only M0 free tier.
- No Flex/Dedicated clusters.
- Few collections/indexes (`incidents`, `cameras`, `source_status`).
- No image/blob storage.
- Bounded logs (`ingestion_runs` with TTL or manual cap).
- Pagination on all list endpoints.
- Short in-process cache for hot reads (e.g. status/incidents summary) to reduce DB load.
- Backend selection is explicit: `MONGODB_URI` set → MongoDB (fail fast with sanitized error if unreachable); unset → in-memory (dev/tests only). `APP_ENV=production` without `MONGODB_URI` refuses to start. The shared client is closed on shutdown. See [docs/MONGODB-ATLAS.md](../MONGODB-ATLAS.md).

### API

- Read-only REST under `/api/v1`.
- JSON responses with explicit `source`, `updatedAt`/`observedAt`, and `freshness`.
- See `docs/API.md` and `docs/DATA-MODEL.md`.

### Frontend-backend contract

- Backend normalizes to frontend-friendly shapes based on `apps/web/src/types/traffic.ts`.
- Frontend will switch from local fixtures to API via server-side fetches (or a small API client layer).
- UI states supported: loading/empty/error/stale/unavailable.
- Demo fixtures remain clearly labeled until real sources are enabled.

## Cost-zero-by-default constraints

- MongoDB Atlas Free (M0) only. No Flex, no Dedicated.
- No Redis, no Kafka, no external queue/cache services.
- No paid map/geocoding/AI/traffic providers without explicit approval.
- No cloud resources created during Phase 1/Phase 2.
- Keep queries/indexes/data transfer efficient for M0 limits.
- Prefer server-side in-memory caching over external cache services.

## Architectural principles

1. Start with a modular application, not microservices.
2. Keep source-specific parsing behind adapters.
3. Normalise source data into internal domain models.
4. Store provenance and source timestamps with imported records.
5. Treat freshness and source health as first-class data.
6. Make AI read-only and tool-driven; it must not fabricate missing data.
7. Keep provider credentials server-side.
8. Minimise personal data and avoid retaining precise location history by default.
9. Keep server components as the default; add client boundaries only where interaction requires them.
10. Validate external data permissions before building production integrations.
11. Cost zero by default.

## Security and privacy

See [SECURITY.md](SECURITY.md). Public repository files must contain no secrets, private endpoints, production hostnames, personal data or real location traces.
