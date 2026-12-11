# Design system — Dark Command Center

## Brand personality
Confident, precise, calm and useful. The interface should feel like a modern mobility operations product, not a cyberpunk game or a warning dashboard.

## Colour tokens
| Token | Hex | Purpose |
|---|---|---|
| Background | #0B0E12 | Main application canvas |
| Surface | #141A21 | Cards and panels |
| Surface raised | #202833 | Nested surfaces and hover states |
| Brand | #FF6B35 | Primary actions and selected navigation |
| Critical | #EF4444 | Verified critical incidents |
| Success | #22C55E | Confirmed normal/flowing status |
| Information | #38BDF8 | Camera and informational content |
| Text primary | #F1F5F9 | Main text |
| Text secondary | #9CA3AF | Supporting text |
| Border | #29313B | Subtle separators |

Do not use colour as the only way to communicate status. Pair it with text, icons or patterns. Red is reserved for genuinely critical states; orange is the brand/action colour.

## Typography
- Inter for interface text, labels and body copy.
- Space Grotesk for selected display headings and prominent numbers.
- Use tabular numerals for counters, timestamps and measurements.
- Maintain readable contrast and avoid tiny labels.

## Layout and surfaces
- Dark graphite foundation with restrained contrast between surfaces.
- Moderate corner radii; avoid making every component a pill.
- Subtle one-pixel borders instead of heavy shadows.
- Reserve translucency for floating map controls and overlays.
- Keep spacing consistent on an 8-point rhythm.
- Design mobile layouts first, then adapt to tablet and desktop.

## Navigation
### Mobile
Bottom navigation: Inicio, Mapa, Cámaras, Rutas, Nome AI. Keep labels visible and the active item clearly marked.
### Desktop
Persistent side navigation with the same destinations. Global search and source-health context belong in the top bar.

## Core components
- Traffic status summary.
- Metric/quick-access card.
- Incident list item with severity, location, source and update time.
- Source freshness indicator.
- Camera preview with availability and timestamp.
- Map layer control.
- Route summary.
- Nome AI prompt and answer with source references.

## Map styling
Use a restrained dark basemap. Road classes should remain distinguishable. Incident symbols must be legible at common zoom levels and should not obscure one another. Provide a list alternative for map information.

## Motion
Use short, purposeful transitions. Avoid continuous pulsing or flashing. Respect reduced-motion preferences. Never animate a stale-data indicator in a way that suggests live updates.

## Responsive behaviour
- Mobile dashboard is the landing experience.
- Map controls must be reachable with one hand where practical.
- Desktop can show map, incidents and camera previews simultaneously.
- Do not simply shrink desktop tables onto mobile; convert them to readable cards or focused detail views.

## Accessibility
Target WCAG 2.2 AA. Ensure keyboard navigation, visible focus, semantic headings, screen-reader labels, sufficient contrast and non-colour status cues.
