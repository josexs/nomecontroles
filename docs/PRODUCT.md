# Product vision

## Nomecontroles
A mobile-first traffic intelligence experience for Spain, with a desktop command-center mode.

**Promise:** understand the road situation quickly, then explore the detail you need.

## Target use cases
1. Check nearby road conditions before setting off.
2. Review incidents and restrictions along a planned journey.
3. Find and view available public traffic cameras.
4. Consult published speed-camera information.
5. Ask Nome AI questions about information currently available in the platform.

The product provides situational awareness. It must not encourage unsafe interaction while driving; users should check information before travelling or use appropriate hands-free interaction where lawful.

## Information categories
- Traffic incidents, congestion, roadworks and closures.
- Public road-camera catalogue and image availability.
- Officially published fixed speed-camera locations, where permitted.
- Journey context and saved places.
- Clearly labelled community reports, only if moderation and abuse controls are designed.

Unverified reports must never be presented as official facts. Operational police-control locations, private personal data and speculative reports are out of scope.

## Mobile information hierarchy
1. Traffic overview for the selected area.
2. Quick actions: search, map, cameras and route.
3. Relevant nearby incidents.
4. Nearby cameras and their last image/update time.
5. Published radar information.
6. Nome AI entry point.

The dashboard is the mobile landing screen. The map remains a primary destination, not a mandatory first screen.

## Desktop information hierarchy
- Persistent navigation and global search.
- Large interactive map.
- Contextual incident and source-status panel.
- Optional camera wall.
- Nome AI in a collapsible side panel.

## MVP sequence

### Phase 0 — source and legal validation
Inventory candidate sources. Verify terms, licence, attribution, permitted caching and redistribution, rate limits, coverage, image access and freshness. Do not build around an unverified endpoint.

### Phase 1 — visual foundation
Responsive application shell, design tokens, navigation, dashboard with explicitly synthetic fixtures, accessible loading/empty/error states.

### Phase 2 — map and cameras
Map layers, camera catalogue, image viewer and multi-camera layout. Only integrate sources cleared in Phase 0.

### Phase 3 — incidents and journeys
Normalised incident model, filtering, route context and freshness indicators.

### Phase 4 — Nome AI
Read-only assistant tools over the platform's own validated data. Responses must show source and update time, disclose missing data and avoid inventing traffic conditions.

## Non-goals for the initial release
- Turn-by-turn navigation.
- Emergency dispatch or safety-critical advice.
- Claims of complete national coverage.
- Predicting police controls or publishing unverified operational locations.
- Complex social network or unmoderated real-time reporting.
- Autonomous agents that can modify user data or external systems.

## Product quality bar
Every data-driven screen needs explicit loading, empty, stale and source-unavailable states. Every time-sensitive item should expose when it was last updated and, where possible, who supplied it.
