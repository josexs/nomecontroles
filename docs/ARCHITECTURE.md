# Architecture

## Status
Initial direction only. This document does not describe a deployed environment or disclose private infrastructure.

## Proposed shape
- Responsive Angular PWA for mobile and desktop.
- MapLibre GL JS for map rendering, subject to provider/style licensing.
- FastAPI backend for source adapters, normalisation and read APIs.
- A scheduled ingestion process for approved data sources.
- Persistence selected after validating query patterns and operational cost.
- Optional AI provider behind a small abstraction; no provider credentials in source control.

## Architectural principles
1. Start with a modular application, not microservices.
2. Keep source-specific parsing behind adapters.
3. Normalise source data into internal domain models.
4. Store provenance and source timestamps with imported records.
5. Treat freshness and source health as first-class data.
6. Make AI read-only and tool-driven; it must not fabricate missing data.
7. Keep provider credentials server-side.
8. Minimise personal data and avoid retaining precise location history by default.

## Data flow
Approved source -> source adapter -> validation and normalisation -> persistence/cache -> read API -> web application.

Nome AI -> deterministic read-only backend tools -> validated records -> answer with source and freshness metadata.

## Initial domain concepts
- DataSource: provider identity, licence/terms reference, attribution and operational status.
- Camera: public identifier, coordinates, image endpoint reference, availability and last checked time.
- Incident: category, severity, geometry/location, status, source and timestamps.
- Radar: officially published location, classification, source and verification timestamp.
- RouteQuery: transient origin/destination request; avoid persistent storage unless a clear user benefit and consent exist.

These are conceptual entities, not final schemas.

## Reliability
- Never treat missing data as zero incidents.
- Mark stale records explicitly.
- Preserve source timestamps and ingestion timestamps separately.
- Isolate failures by source so one provider outage does not blank the whole application.
- Use bounded retries and respect provider rate limits.
- Do not scrape or redistribute content without permission.

## Security and privacy
See SECURITY.md. Public repository files must contain no secrets, private endpoints, production hostnames, personal data or real location traces.
