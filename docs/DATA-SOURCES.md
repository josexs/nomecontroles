# Data sources — research register (Phase 2/3)

> **Status:** DGT incidents DATEX2 v3.7 adapter implemented for local/dev ingestion+normalization (tested with fixtures). No production deployment/publication of real data. Legal reuse/attribution still requires confirmation (NAP CC-BY vs DGT aviso legal).  
> **Consultation date for verified checks:** 2026-12-11 (Europe/Madrid context).  
> **Rule:** do not integrate a source until terms/licence/redistribution are confirmed for the intended use.

This document replaces the initial placeholder checklist with verified findings and open questions.

## Legend

- **VERIFIED**: official page/endpoint checked on 2026-12-11; sample/metadata inspected.
- **DOCUMENTED (NOT PROBED)**: official documentation found, but endpoint/sample not fully probed in this phase.
- **NOT VERIFIED**: mentioned historically or indirectly; not confirmed.
- **NOT USABLE (for now)**: legal/technical/terms limitation prevents safe reuse now.

## 1. Priority candidates (official)

| Source | Organism | Official URL | Endpoint / resource | Format | Auth | Coverage | Update | Licence / terms | Redistribution / attribution | Limits / cost | Status | Recommendation |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Incidents DGT DATEX2 v3.7 | DGT (MITMA) via NAP | https://nap.dgt.es/en/dataset/incidencias-dgt-datex2-v3-7 | `https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v37.xml` | DATEX2 v3.7 XML (DGT profile) | None observed (public HTTPS pull) | Spanish state road network **except Basque Country and Catalonia** | NAP metadata: 1 min | NAP page: "Licence and Free of charge" + "Creative Commons Attribution" (CC-BY). Condition for use links to DGT aviso legal: https://www.dgt.es/contenido/aviso-legal/ | **Legal review required before production.** CC-BY on NAP suggests reuse with attribution; DGT aviso legal is generic and restrictive in wording. Must confirm compatible reuse/redistribution and required attribution text with DGT/NAP. | No explicit rate limit published on page; treat as fair-use pull. Cost: free. | **VERIFIED** (page + XML sample fetched 2026-12-11) | **Use as first real-source candidate** after legal confirmation. Best fit for incidents MVP. |
| Traffic Incidents (SRTI) LOD DATEX II | DGT via NAP | https://nap.dgt.es/en/dataset/incidencias-de-trafico-srti-en-formato-lod-datex-ii | `http://nap.dgt.es/datex2/lod/dgt/incidencias.rdf` | RDF/XML (LOD DATEX II) | None observed | Same national coverage exclusion (no Basque Country/Catalonia) | NAP metadata: up to 5 min | Same NAP CC-BY / free-of-charge notice; condition for use = DGT aviso legal | Same legal review required | Free; HTTP(S) pull | **DOCUMENTED (NOT PROBED deeply)** | Secondary option. Prefer DATEX2 v3.7 for richer structure; keep as fallback/reference. |
| Cameras DGT DATEX2 v3.7 | DGT via NAP | https://nap.dgt.es/en/dataset/camaras-dgt-datex2-v3-7 | `https://nap.dgt.es/datex2/v3/dgt/DevicePublication/camaras_datex2_v37.xml` | DATEX2 v3.7 XML (DevicePublication, DGT profile) | None observed | State road network **except Basque Country and Catalonia** | NAP metadata: 1 h (catalog/device status). Image freshness is per camera/image URL. | NAP CC-BY / free-of-charge; condition for use = DGT aviso legal | **Legal review required.** Catalogue metadata likely reusable with attribution; image reuse/hotlinking/redistribution must be confirmed separately. | Free | **VERIFIED** (page + XML sample fetched 2026-12-11) | **Use for camera catalogue** after legal confirmation. Treat image display as separate permission question. |
| Camera images referenced by DGT feed (`etraffic.dgt.es`) | DGT (etraffic) | Image URLs appear in camera DATEX2 feed (`fse:deviceUrl`) | Example observed: `https://etraffic.dgt.es/camarasEtraffic/{id}.jpg` | JPEG image | None observed (HTTP 200 on sample) | Only cameras present in DGT feed | Observed headers on sample: `cache-control: max-age=120`, `last-modified` present (sampled 2026-12-11) | No explicit image licence found on image response; DGT aviso legal applies generally; NAP dataset licence may not automatically cover image redistribution | **Do not assume redistributable/hotlinkable.** Need explicit confirmation for embedding in a public web app and for caching/proxying. | Free but unknown limits; avoid aggressive polling | **VERIFIED existence / NOT VERIFIED for reuse** | **Do not embed in production until permission clarified.** MVP option: link to official DGT camera page or show metadata only. |
| Fixed radars DGT | DGT via NAP | https://nap.dgt.es/en/dataset/radares-fijos-dgt | `https://nap.dgt.es/datex2/dgt/PredefinedLocationsPublication/radares/content.xml` | DATEX2 v1.0 XML (`PredefinedLocationsPublication`) | None observed | State road network **except Basque Country and Catalonia** | NAP metadata: 1 h; observed feed `publicationTime` 2025-12-18 (catalogue changes rarely) | NAP CC-BY / free-of-charge; condition for use = DGT aviso legal | Legal review required for production; attribution to DGT required in app/docs | Free | **VERIFIED + IMPLEMENTED** (2026-12-13: 690 `CabinasCinemometro` points + 47 `CinemometrosVelocidadMedia` linears; see §2.3) | Published locations only — never operational police controls (out of scope, see PRODUCT.md). |
| DGT vigilance equipment / published control points (PDF/XLSX) | DGT | https://www.dgt.es/conoce-el-estado-del-trafico/vigilancia-y-control/equipos-y-tramos-de-vigilancia/ | PDFs/XLSX linked on page (e.g. `INFORME_CINEMOMETROS_WEB_OK_20260803_extra.pdf`, `EQUIPOS.pdf`, `Tramos-senalizacion-Motos_-WEB-mayo-2022.xlsx`) | PDF/XLSX documents | None | National (DGT-managed) | Manual/page-updated (page shows update 2026-08-03) | DGT aviso legal; no clear machine-readable reuse licence on page | Redistribution of extracted data requires legal review; attribution likely needed | Free download | **VERIFIED page exists** (2026-12-11), files not parsed | Useful as reference; **not suitable as primary automated feed**. |

## 2. Real samples (verified 2026-12-11)

### 2.1 DGT Incidents DATEX2 v3.7 (sample)

Observed fields in sample:
- Feed: `publicationTime`, `publicationCreator` (DGT), feed description.
- Situation: `sit:situation id`.
- Record: `sit:situationRecord` type (`RoadOrCarriagewayOrLaneManagement` seen), id, version.
- Times: `situationRecordCreationTime`, `situationRecordVersionTime`, validity start (`overallStartTime`), validity status.
- Status: `informationStatus` (real), `probabilityOfOccurrence`.
- Cause: `causeType` / `detailedCauseType` (e.g. `roadMaintenance` / `roadworks`).
- Location: road name, carriageway/lane info, lat/lon, km point, direction, autonomous community, municipality, province.
- Management: `roadOrCarriagewayOrLaneManagementType` (e.g. `narrowLanes`), compliance, vehicle applicability.

Implication: feed is rich enough for MVP incident normalization (id, type/cause, road, km, coords, direction, admin area, timestamps, status). Severity may need internal mapping (not always explicit in same way as UI).

### 2.2 DGT Cameras DATEX2 v3.7 (sample)

Observed fields in sample:
- Device: `ns2:device` id/version, `typeOfDevice=camera`.
- Times: `lastUpdateOfDeviceInformation`, feed `publicationTime`.
- Location: road name, road destination, lat/lon, km point, province, direction.
- Image URL: `fse:deviceUrl` (e.g. `https://etraffic.dgt.es/camarasEtraffic/176130.jpg`).

Implication: good for camera catalogue (id, name/road, coords, km, direction, province, last update, image URL reference). Missing fields vs frontend: region name, explicit availability state (must be inferred/checked).

**Status (Phase 5, implemented 2026-12-12):** camera catalogue integrated for local/dev (`apps/api` adapter `DGTCameraAdapter` + `Camera` model + `CameraIngestionService` + REST `GET /api/v1/cameras`, `GET /api/v1/cameras/{id}`, status entry `dgt_cameras_v37`; frontend `/camaras` + map layer wired to live metadata). Verified live: 1983 devices, all `camera`, unique ids, zero missing coords/road/province/url/km, directions mostly positive/negative.
- **Images (decision by product owner, 2026-12-12):** `fse:deviceUrl` is exposed as `imageUrl` metadata and rendered by the frontend as a direct hotlink (`<img src>` to `etraffic.dgt.es`, loaded by the user's browser). Nothing is downloaded, stored, cached or proxied by Nomecontroles — MongoDB keeps only the URL string; no image bytes ever touch the backend or disk. The earlier caution (NAP CC-BY vs DGT aviso legal tension) is superseded by the owner's explicit decision to show the images; attribution to DGT/NAP remains required in app/docs.

### 2.3 DGT Fixed radars (sample — implemented 2026-12-13)

Observed fields in sample:
- DATEX2 v1.0 `PredefinedLocationsPublication`.
- Predefined location sets: `CabinasCinemometro` (690 points), `CinemometrosVelocidadMedia` (47 linears).
- Point: `tpegpointLocation` lat/lon + `referencePoint` (`roadNumber`, `directionRelative`, `referencePointDistance` in meters, `directionNamed`, `provinceINEIdentifier`, `singularity`).
- Linear: `tpeglinearLocation` from/to coordinates + linkName road + `referencePointLinear` primary/secondary (km from/to, direction, province INE).

Implication (implemented): `CabinasCinemometro` → `fixed` (device point, km = meters/1000, province via static INE table, direction = named sense or relative); `CinemometrosVelocidadMedia` → `section` (LineString from→to, km start/end). No speed limits anywhere in the feed (always null downstream); no per-device operational status (cabins ≠ confirmed active radars — stated in UI/docs). Feed `publicationTime` 2025-12-18 is old but genuine: exposed per record as `feedPublicationTime`, distinct from our `observedAt`; catalogue polling is daily with a 48h stale threshold. Verified live: 737 locations parsed, zero missing road/geometry after skip rules.

## 3. Coverage gaps / important constraints

- DGT NAP datasets explicitly exclude **Basque Country and Catalonia** for the covered state-network feeds. National coverage claim is not possible without adding regional sources.
- Regional/municipal sources (SCT/Catalonia, Traffic Basque Country, Madrid, etc.) exist in NAP ecosystem but were not validated in this phase. They require separate schema/licence checks.
- DGT `aviso legal` (checked 2026-12-11) is generic/restrictive in wording; NAP dataset pages mark CC-BY. This legal tension must be resolved before production reuse/redistribution.

## 4. Historical Nomecontroles source (RACE) — reference only

- Historical reference: `mapas.race.es` / `ObtenerDatos` (legacy project context).
- Status: **NOT VERIFIED / NOT USABLE by default**.
- Action: do not reuse old endpoints, scrapers, image URLs, or data shapes without fresh legal/technical validation. No scraping.

## 5. Cartography / geocoding / routing (free options, terms-sensitive)

| Option | Type | What it provides | Licence / terms (high level) | Cost | Risk / note | Recommendation |
|---|---|---|---|---|---|---|
| OpenStreetMap data | Data | Roads, place names, geometries | ODbL (attribution + share-alike obligations for derived DBs; review before use) | Free data | Compliance obligations must be designed in (attribution, derived DB) | Good base for map context; legal review needed for derived datasets. |
| Nominatim (public OSM service) | Public geocoding API | Geocoding/reverse geocoding | Nominatim Usage Policy: max 1 req/s, valid User-Agent/Referer, no heavy/autocomplete bulk use; public service not for high-volume/commercial dependence without caution | Free public service | **Not a reliable production dependency** for sustained traffic; usage can be restricted | Use only for low-volume dev/manual tests; prefer self-host or alternative if needed later. |
| OSRM (public demo server) | Public routing API | Route calculation | Public demo is for demos/testing; not SLA-backed production. Reachability checked during implementation (Madrid→Valencia returned 356.7 km). | Free demo | **INTEGRATED as dev provider** (`OSRMRouter`, `GET /api/v1/routes`: driving profile, GeoJSON, validated geometry). Low-volume use only; self-host (osrm-backend docker + OSM extract) if routing becomes core. | No production dependency without self-host. |
| Photon / GraphHopper | Software/services | Geocoding/routing | OSS software; public services have their own limits/terms. Reachability checked during implementation. | Software free; hosted service terms vary | **Photon INTEGRATED as dev provider** (`PhotonGeocoder`, `GET /api/v1/geocode`: keyless, fair use, Spain bias (peninsula + Balearics and Canary Islands via two boxes), max 10). Low-volume/autocomplete use; self-host (Photon + OSM extract) or Nominatim (1 req/s policy) if geocoding becomes core. | Don't confuse OSS with free unlimited hosting. |


## 5.1. Integrity / closure limitation (Phase 3 implementation, lifecycle T1–T4)

- The DGT DATEX2 v3.7 `SituationPublication` feed is a per-fetch XML snapshot, but it does **not** expose a verifiable total record count, checksum, or completeness marker.
- A well-formed HTTP 200 XML response can still be partial; payload validity does not prove completeness.
- **Conservative policy implemented:** incidents are upserted when observed; re-observations merge conservatively (informative values win; `None`/empty/`"unknown"` never overwrite; timestamps never rewind; geometries validated; `raw` deep-merged). Missing incidents are **not** auto-closed by absence: they become `unseen` (displayed dimmed via `stale` freshness) when `observedAt` ages past the 300 s threshold, but status is never changed to `cleared` and no resolution is inferred.
- `lastSuccessAt`/source freshness indicates feed fetch success, not per-incident liveness.

## 6. Recommendation (Phase 2)

1. **Primary candidate:** DGT Incidents DATEX2 v3.7 (NAP) — verified, structured, real-time, no auth, free.
2. **Secondary:** DGT Cameras DATEX2 v3.7 catalogue — verified; images shown as direct DGT hotlink (no storage/proxy) per product-owner decision 2026-12-12.
3. **Tertiary (implemented 2026-12-13):** DGT Fixed radars DATEX2 — published locations as `SpeedControl` (`fixed`/`section`) via `GET /api/v1/speed-controls`; upstream catalogue cadence roughly daily, 48h stale threshold. Nomecontroles only polls it when explicitly enabled (default `DGT_RADARS_POLL_INTERVAL_SECONDS=0` = manual-only); UI states cabin≠active-radar and exposes the old feed `publicationTime` honestly.
4. **Defer:** routing/geocoding integrations (public free endpoints not dependable), regional gap-filling sources, image proxying/caching.

## 7. Legal/operational checks before implementation

- Confirm DGT/NAP reuse rights for CC-BY + aviso-legal condition (especially redistribution and commercial/public-app use).
- Define attribution text placement in app/docs.
- Confirm camera image embedding/hotlinking/caching policy (product-owner decision 2026-12-12: direct hotlink, no caching/proxying/storage).
- Define polling intervals (respect source freshness; incidents 1-2 min, cameras/radars slower).
- Add source health/staleness handling.
- Do not store camera images in MongoDB.
