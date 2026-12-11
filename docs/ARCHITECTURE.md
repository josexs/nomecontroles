# Architecture

## Status
Initial implementation direction. This document does not describe a deployed environment or disclose private infrastructure.

## Technology baseline
- **Web:** Next.js App Router, React and TypeScript.
- **Rendering and SEO:** server rendering for indexable, data-backed pages; static generation where content and freshness requirements allow it; client components only for genuinely interactive areas.
- **Styling:** Tailwind CSS, following the Dark Command Center design system.
- **Maps:** MapLibre GL JS, subject to selecting and validating a suitable tile/style provider and its licence.
- **Backend:** Python + FastAPI for source adapters, normalisation, ingestion and read APIs.
- **Persistence:** MongoDB as the initial candidate, with geospatial indexes; validate actual query patterns before committing to it.
- **Cache/jobs:** introduce Redis and a scheduler only when justified by ingestion and freshness requirements.
- **Deployment:** Docker-based, initially as a small modular application rather than microservices.

## Application boundaries
- The Next.js application owns routing, page rendering, metadata, accessible UI and browser interactions.
- FastAPI owns domain APIs, source integrations, validation and data access.
- Ingestion jobs fetch only approved sources, normalise records and persist provenance/freshness metadata.
- Nome AI uses read-only, deterministic backend tools; provider credentials remain server-side.

## Rendering strategy
- Public, indexable pages (for example, road, camera and region landing pages) should render meaningful content on the server and expose unique metadata/canonical URLs.
- Use static generation only when its regeneration and freshness model is appropriate for the underlying data.
- Highly interactive experiences such as the live map, filters, camera wall and AI chat may use client components, while retaining useful server-rendered page structure and metadata.
- Do not make SEO depend on client-side fetching for the primary content of indexable pages.
- Avoid generating thin or near-duplicate pages merely to target search keywords.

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

## Data flow
Approved source -> source adapter -> validation and normalisation -> persistence/cache -> FastAPI read API -> Next.js application.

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
