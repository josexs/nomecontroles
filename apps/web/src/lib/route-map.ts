/**
 * Lifecycle controller for the /rutas MapLibre instance.
 *
 * Rules enforced here (not left to effect ordering):
 * - Sources and layers are created only inside the style `load` event —
 *   never before the style and its sources are available.
 * - Readiness is tracked per map instance (epoch): a stale `load` from a
 *   superseded instance can never mark a newer instance ready, and recreating
 *   the map always resets readiness (no stuck `ready === true`).
 * - Re-attaching disposes the previous instance first (listeners off, map
 *   removed): no duplicated listeners, sources, layers or instances.
 * - Data set before readiness is stored and applied on `load`; data set
 *   after disposal is a no-op. Disposal is idempotent and unmount-safe.
 *
 * The component keeps the container mounted and calls `attach` once per
 * style; route recalculations only push data (never recreate the map).
 */

export type RouteMapKind = "incident" | "camera" | "control";

export interface MapClickFeature {
  properties?: Record<string, unknown> | null;
}

export interface MapClickEvent {
  features?: Array<MapClickFeature> | null;
}

/** Minimal structural surface of maplibre-gl.Map used by this controller. */
export interface RouteMapInstance {
  on(event: "load", cb: () => void): void;
  on(event: "click", layer: string, cb: (e: MapClickEvent) => void): void;
  off(event: "click", layer: string, cb: (e: MapClickEvent) => void): void;
  addSource(id: string, opts: unknown): void;
  addLayer(opts: unknown): void;
  getSource(id: string): unknown;
  easeTo(opts: unknown): void;
  fitBounds(bounds: unknown, opts?: unknown): void;
  remove(): void;
}

export type RouteMapFactory = (container: HTMLElement, style: string) => RouteMapInstance;

export interface RouteMapCallbacks {
  onSelect: (kind: RouteMapKind, id: string) => void;
  onReady: (ready: boolean) => void;
}

export interface RouteCorridorFeatures {
  incidents: Array<{ lng: number; lat: number; id: string }>;
  cameras: Array<{ lng: number; lat: number; id: string }>;
  controls: Array<{ lng: number; lat: number; id: string }>;
}

const ROUTE_SOURCE = "route-src";
const INCIDENTS_SOURCE = "route-incidents-src";
const CAMERAS_SOURCE = "route-cameras-src";
const CONTROLS_SOURCE = "route-controls-src";

const EMPTY_COLLECTION = { type: "FeatureCollection", features: [] };

const CLICK_LAYERS: Array<{ layer: string; kind: RouteMapKind }> = [
  { layer: "r-inc-points", kind: "incident" },
  { layer: "r-cam-points", kind: "camera" },
  { layer: "r-ctl-points", kind: "control" },
];

function pointFeatures(items: Array<{ lng: number; lat: number; id: string }>): unknown {
  return {
    type: "FeatureCollection",
    features: items.map((f) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [f.lng, f.lat] },
      properties: { id: f.id },
    })),
  };
}

export class RouteMapController {
  private map: RouteMapInstance | null = null;
  private epoch = 0;
  private readyEpoch: number | null = null;
  private callbacks: RouteMapCallbacks | null = null;
  private clickHandlers: Array<{ layer: string; kind: RouteMapKind; fn: (e: MapClickEvent) => void }> = [];
  private pendingRoute: Array<[number, number]> | null = null;
  private pendingCorridor: RouteCorridorFeatures | null = null;

  get ready(): boolean {
    return this.map !== null && this.readyEpoch === this.epoch;
  }

  /**
   * Attach a map instance to a live container. Always disposes any previous
   * instance first, then resets readiness: the new instance must earn its own
   * `load` before any data flows to it.
   */
  attach(container: HTMLElement, style: string, factory: RouteMapFactory, callbacks: RouteMapCallbacks): void {
    this.dispose();
    this.epoch += 1;
    const id = this.epoch;
    this.callbacks = callbacks;
    this.callbacks.onReady(false);
    const map = factory(container, style);
    this.map = map;
    map.on("load", () => {
      // Ignore stale loads from superseded instances.
      if (this.map !== map || this.epoch !== id) return;
      this.createSourcesAndLayers(map);
      // Click listeners are registered here — only after the layers exist
      // (MapLibre requires existing layers) and exactly once per instance.
      // Each handler re-checks the instance so events from a disposed map
      // can never leak into the current selection.
      for (const { layer, kind } of CLICK_LAYERS) {
        const fn = (e: MapClickEvent) => {
          if (this.map !== map || this.epoch !== id) return;
          const clicked = e.features?.[0]?.properties?.["id"];
          if (typeof clicked === "string" && clicked) this.callbacks?.onSelect(kind, clicked);
        };
        this.clickHandlers.push({ layer, kind, fn });
        map.on("click", layer, fn);
      }
      this.readyEpoch = id;
      this.applyPending(map);
      this.callbacks?.onReady(true);
    });
  }

  /** Push route geometry; stored when not ready, applied on `load`. */
  setRouteData(coords: Array<[number, number]>): void {
    this.pendingRoute = coords;
    if (this.ready && this.map) this.applyRoute(this.map, coords);
  }

  /** Push corridor markers; stored when not ready, applied on `load`. */
  setCorridorData(corridor: RouteCorridorFeatures): void {
    this.pendingCorridor = corridor;
    if (this.ready && this.map) this.applyCorridor(this.map, corridor);
  }

  /** Center on a point (selection fly-to). No-op unless an instance is ready. */
  focus(lng: number, lat: number, zoom = 9): void {
    if (!this.ready || !this.map) return;
    try {
      this.map.easeTo({ center: [lng, lat], zoom, duration: 500 });
    } catch {
      // Transient map state; selection still renders.
    }
  }

  /** Fit the viewport to a polyline. No-op unless an instance is ready. */
  fitTo(coords: Array<[number, number]>): void {
    if (!this.ready || !this.map || coords.length < 2) return;
    try {
      let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
      for (const [lng, lat] of coords) {
        if (lng < minLng) minLng = lng;
        if (lat < minLat) minLat = lat;
        if (lng > maxLng) maxLng = lng;
        if (lat > maxLat) maxLat = lat;
      }
      this.map.fitBounds([[minLng, minLat], [maxLng, maxLat]], { padding: 60, maxZoom: 10, duration: 600 });
    } catch {
      // Transient map state.
    }
  }

  dispose(): void {
    const map = this.map;
    this.map = null;
    this.readyEpoch = null;
    this.pendingRoute = null;
    this.pendingCorridor = null;
    this.clickHandlers = [];
    this.callbacks?.onReady(false);
    this.callbacks = null;
    if (!map) return;
    try {
      map.remove();
    } catch {
      // Already removed: disposal stays idempotent.
    }
  }

  private createSourcesAndLayers(map: RouteMapInstance): void {
    const empty = EMPTY_COLLECTION;
    map.addSource(ROUTE_SOURCE, { type: "geojson", data: empty });
    map.addSource(INCIDENTS_SOURCE, { type: "geojson", data: empty, cluster: true, clusterRadius: 48, clusterMaxZoom: 13 });
    map.addSource(CAMERAS_SOURCE, { type: "geojson", data: empty, cluster: true, clusterRadius: 52, clusterMaxZoom: 13 });
    map.addSource(CONTROLS_SOURCE, { type: "geojson", data: empty, cluster: true, clusterRadius: 52, clusterMaxZoom: 13 });
    map.addLayer({ id: "route-line", type: "line", source: ROUTE_SOURCE, paint: { "line-color": "#FF6B35", "line-width": 4, "line-opacity": 0.9 } });
    map.addLayer({ id: "route-line-glow", type: "line", source: ROUTE_SOURCE, paint: { "line-color": "#FF6B35", "line-width": 9, "line-opacity": 0.25 } });
    const dot = (prefix: string, source: string, color: string) => {
      map.addLayer({ id: `${prefix}-clusters`, type: "circle", source, filter: ["has", "point_count"], paint: { "circle-color": "#1A2230", "circle-stroke-color": color, "circle-stroke-width": 2, "circle-radius": ["step", ["get", "point_count"], 14, 20, 18, 100, 23] } });
      map.addLayer({ id: `${prefix}-count`, type: "symbol", source, filter: ["has", "point_count"], layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 10 }, paint: { "text-color": "#F1F5F9" } });
      map.addLayer({ id: `${prefix}-points`, type: "circle", source, filter: ["!", ["has", "point_count"]], paint: { "circle-color": color, "circle-radius": 6, "circle-stroke-color": "#0B0E12", "circle-stroke-width": 2 } });
    };
    dot("r-inc", INCIDENTS_SOURCE, "#EF4444");
    dot("r-cam", CAMERAS_SOURCE, "#38BDF8");
    dot("r-ctl", CONTROLS_SOURCE, "#A78BFA");
  }

  private applyPending(map: RouteMapInstance): void {
    if (this.pendingRoute) this.applyRoute(map, this.pendingRoute);
    if (this.pendingCorridor) this.applyCorridor(map, this.pendingCorridor);
  }

  private applyRoute(map: RouteMapInstance, coords: Array<[number, number]>): void {
    setSourceData(map, ROUTE_SOURCE, {
      type: "FeatureCollection",
      features: coords.length >= 2 ? [{ type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties: {} }] : [],
    });
  }

  private applyCorridor(map: RouteMapInstance, corridor: RouteCorridorFeatures): void {
    setSourceData(map, INCIDENTS_SOURCE, pointFeatures(corridor.incidents));
    setSourceData(map, CAMERAS_SOURCE, pointFeatures(corridor.cameras));
    setSourceData(map, CONTROLS_SOURCE, pointFeatures(corridor.controls));
  }
}

function setSourceData(map: RouteMapInstance, id: string, data: unknown): void {
  try {
    const source = map.getSource(id) as { setData: (d: unknown) => void } | undefined;
    source?.setData(data);
  } catch {
    // Transient style state; the next update re-applies.
  }
}
