# Nomecontroles

**Traffic intelligence for Spain.**

Nomecontroles is an early-stage project exploring a clear, mobile-first way to understand road conditions: traffic incidents, road cameras, published speed-camera information and journey context — brought together in one interface.

The product vision combines a fast mobile dashboard with a richer desktop traffic command center. **Nome AI** is the planned assistant for asking questions about information available in the platform.

> **Project status:** concept and foundation. Live traffic data, camera availability, regional coverage and integrations are not yet guaranteed. Screenshots, sample metrics and fixture data must be clearly labelled as illustrative.

## Product principles
- Mobile-first, with a first-class desktop experience.
- Useful at a glance; detailed when requested.
- Clear source attribution and last-updated timestamps.
- Distinguish verified official information from community reports.
- Never present stale or unavailable data as live.
- Privacy and security by default.
- Keep architecture and operating cost proportionate to the product.

## Planned experience
- **Dashboard:** nearby traffic summary, relevant incidents and quick actions.
- **Map:** interactive road map with selectable information layers.
- **Cameras:** browse available public camera imagery and build a camera wall.
- **Routes:** inspect available traffic information along a journey.
- **Nome AI:** ask questions answered from platform data, with source and freshness context.

## Design direction
Dark Command Center: graphite surfaces, restrained orange accents, red reserved for critical alerts, and clear information hierarchy. See [DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md).

## Technology direction
The current implementation direction is Next.js (App Router) with React and TypeScript for the web application, Tailwind CSS for styling, MapLibre GL JS for mapping, and Python/FastAPI for the backend and ingestion APIs. MongoDB is the initial persistence candidate, subject to validating geospatial query needs and operating cost. These are architectural decisions for the initial build, not a claim that a production system already exists.

## Data and integrations
No external data source is assumed to be available for unrestricted reuse. Before enabling an integration, the project must review its terms, licence, attribution requirements, rate limits, update frequency, coverage and redistribution permissions. See [DATA-SOURCES.md](docs/DATA-SOURCES.md).

## Development status
This repository currently contains product and design foundations. It does not contain production credentials, private infrastructure configuration or live user data.

## Security
Never commit secrets, access tokens, private keys, production configuration, personal data or real user location history. Use local environment variables and keep .env files out of version control. See [SECURITY.md](docs/SECURITY.md).

## License
No open-source licence has been selected yet. Until a licence is added, all rights are reserved by the copyright holder. Do not assume the code is available for reuse.

## Disclaimer
Nomecontroles is an independent project and is not affiliated with, endorsed by or operated by the Spanish traffic authorities or any data provider. Information availability and accuracy depend on the underlying sources. Always follow road signs, official instructions and applicable traffic regulations.
