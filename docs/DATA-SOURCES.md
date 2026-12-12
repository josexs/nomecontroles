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
| Fixed radars DGT | DGT via NAP | https://nap.dgt.es/en/dataset/radares-fijos-dgt | `https://nap.dgt.es/datex2/dgt/PredefinedLocationsPublication/radares/content.xml` | DATEX2 v1.0 XML (`PredefinedLocationsPublication`) | None observed | State road network **except Basque Country and Catalonia** | NAP metadata: 1 h. Metadata date 2016 on NAP page; feed `publicationTime` observed 2025-12-18 in sample. | NAP CC-BY / free-of-charge; condition for use = DGT aviso legal | Legal review required; also verify semantic meaning (fixed/section/speed-control points) before labeling. | Free | **VERIFIED endpoint/sample** (2026-12-11) | Candidate for published speed-control locations, but needs schema review and legal confirmation. |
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
- **Image display decision (2026-12-12): personal/private use approved by the project owner.** The owner has explicitly chosen to proceed with direct browser hotlinking of the DGT `fse:deviceUrl` images for the initial personal instance of Nomecontroles, accepting the practical risks that DGT may block/change the URLs or object to the embedding. This is a product-owner decision for a personal, non-commercial deployment; it is **not** a legal determination, does not establish a general redistribution licence, and must not be represented as approval for a public/commercial launch. Implementation scope: expose the source URL as read-only `imageUrl` metadata and render it directly from the browser; do not download, proxy, cache, transform, or store image bytes in MongoDB. Keep source attribution and document the external dependency. Revisit this decision before making the service public, commercial, or available to other users. The NAP CC-BY notice and DGT aviso-legal wording remain in tension and are not represented as legally resolved.

### 2.3 DGT Fixed radars (sample)

Observed fields in sample:
- DATEX2 v1.0 `PredefinedLocationsPublication`.
- Predefined location sets (e.g. `CinemometrosVelocidadMedia`).
- Linear segment with `from/to` coordinates and road/town descriptors.

Implication: usable as static geometry reference, but schema is older (v1.0) and semantics need careful mapping (section speed controls vs fixed). Not the same shape as incidents/cameras v3.7.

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
| OSRM (public demo server) | Public routing API | Route calculation | Public demo is for demos/testing; not SLA-backed production | Free demo | Not production-safe | Prototype only; self-host if routing becomes core. |
| Photon / GraphHopper | Software/services | Geocoding/routing | OSS software; public services have their own limits/terms | Software free; hosted service terms vary | Don't confuse OSS with free unlimited hosting | Keep as alternatives; no integration now. |


## 5.1. Integrity / closure limitation (Phase 3 implementation)

- The DGT DATEX2 v3.7 `SituationPublication` feed is a per-fetch XML snapshot, but it does **not** expose a verifiable total record count, checksum, or completeness marker.
- A well-formed HTTP 200 XML response can still be partial; payload validity does not prove completeness.
- **Conservative policy implemented:** incidents are upserted when observed; missing incidents are **not** auto-closed by absence. Their `freshness` becomes `stale` when `observedAt` ages past the threshold, but status is not changed to `cleared` without proof.
- `lastSuccessAt`/source freshness indicates feed fetch success, not per-incident liveness.

## 6. Recommendation (Phase 2)

1. **Primary candidate:** DGT Incidents DATEX2 v3.7 (NAP) — verified, structured, real-time, no auth, free.
2. **Secondary:** DGT Cameras DATEX2 v3.7 catalogue — verified; image display deferred pending legal/technical decision.
3. **Tertiary:** DGT Fixed radars DATEX2 — verified feed exists but older schema; use only for officially published locations after mapping/legal review.
4. **Defer:** routing/geocoding integrations (public free endpoints not dependable), regional gap-filling sources, and any image downloading, proxying, caching, transformation, or persistent storage. Direct browser hotlinking is approved only for the owner's initial personal/non-commercial instance as described in §2.2; reassess before public or commercial availability.

## 7. Legal/operational checks before implementation

- Confirm DGT/NAP reuse rights for CC-BY + aviso-legal condition (especially redistribution and commercial/public-app use).
- Define attribution text placement in app/docs.
- Camera images: direct browser hotlinking is an owner-approved personal-use decision only; no downloading/proxying/caching/storage. Reassess rights and technical terms before any public or commercial launch.
- Define polling intervals (respect source freshness; incidents 1-2 min, cameras/radars slower).
- Add source health/staleness handling.
- Do not store camera images in MongoDB.
