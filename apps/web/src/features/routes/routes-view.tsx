"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  ArrowLeftRight,
  Route as RouteIcon,
  MapPin,
  AlertTriangle,
  Camera as CameraIcon,
  Gauge,
  X,
  Info,
  RefreshCw,
} from "lucide-react";
import { Panel, PanelHeader, EmptyState } from "@/components/ui/panel";
import { SeverityBadge, CameraStatusBadge, FreshnessLabel } from "@/components/ui/status";
import { formatCategory } from "@/lib/utils";
import { formatDistance } from "@/lib/geo";
import { getPlaces, getRoute, formatRouteDistance, formatRouteDuration, type RoutePlace, type RoutePath } from "@/lib/routing";
import { buildCorridor, ROUTE_CORRIDOR_M, type CorridorMatch, type CorridorAvailability } from "@/lib/route-geo";
import { getIncidentMarkerPoint } from "@/lib/incident-geo";
import { getCameraMarkerPoint } from "@/lib/camera-geo";
import { getSpeedControlMarkerPoint } from "@/lib/speed-control-geo";
import { loadAllIncidentsForMap } from "@/lib/incidents";
import { loadAllCameras } from "@/lib/cameras";
import { loadAllSpeedControls, formatSpeedControlKind } from "@/lib/speed-controls";
import { useDebouncedValue } from "@/lib/global-search";
import type { Camera, Incident, SpeedControl } from "@/types/traffic";

const DEFAULT_STYLE = "https://tiles.openfreemap.org/styles/dark";

type CorridorCategory<T> = {
  matches: Array<CorridorMatch<T>>;
  availability: CorridorAvailability;
};

type CorridorData = {
  incidents: CorridorCategory<Incident>;
  cameras: CorridorCategory<Camera>;
  controls: CorridorCategory<SpeedControl>;
};

function PlaceField({
  label,
  text,
  onText,
  place,
  onPick,
}: {
  label: string;
  text: string;
  onText: (v: string) => void;
  place: RoutePlace | null;
  onPick: (p: RoutePlace | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const debounced = useDebouncedValue(text, 300);
  const [options, setOptions] = useState<RoutePlace[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = debounced.trim();
    if (q.length < 2) {
      setOptions([]);
      setSearching(false);
      setError(null);
      return;
    }
    const ctrl = new AbortController();
    setSearching(true);
    setError(null);
    getPlaces(q, ctrl.signal)
      .then((res) => {
        setOptions(res.items);
        setSearching(false);
        if (res.error) setError(res.error);
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Búsqueda no disponible");
        setSearching(false);
      });
    return () => ctrl.abort();
  }, [debounced]);

  return (
    <div className="relative">
      <label className="mb-1.5 block text-sm font-medium text-text-primary">{label}</label>
      <div className="relative">
        <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
        <input
          type="text"
          value={text}
          onChange={(e) => {
            onText(e.target.value);
            setOpen(true);
            if (place) onPick(null);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder="Ej. Zaragoza, Valencia…"
          autoComplete="off"
          aria-label={`${label}: escribe para buscar localidades`}
          className="h-10 w-full rounded-lg border border-border bg-background/50 py-2 pl-9 pr-9 text-sm text-text-primary placeholder:text-text-secondary/70 focus:border-brand/60 focus:outline-none"
        />
        {text && (
          <button
            type="button"
            aria-label={`Limpiar ${label}`}
            onClick={() => {
              onText("");
              onPick(null);
              setOptions([]);
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-text-secondary hover:text-text-primary"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
      {place && (
        <p className="mt-1.5 truncate text-xs text-success">
          ✓ {place.name}{place.detail ? ` · ${place.detail}` : ""}
        </p>
      )}
      {open && (searching || error || options.length > 0) && !place && (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-xl scrollbar-thin" role="listbox" aria-label={`Sugerencias para ${label}`}>
          {searching && <li className="px-3 py-2 text-xs text-text-secondary">Buscando localidades…</li>}
          {error && !searching && <li className="px-3 py-2 text-xs text-warning">{error}</li>}
          {!searching && !error && options.map((opt) => (
            <li key={opt.id} role="option" aria-selected="false">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onPick(opt);
                  onText(opt.name);
                  setOpen(false);
                }}
                className="flex w-full flex-col gap-0.5 rounded-md px-3 py-2 text-left hover:bg-surface-raised"
              >
                <span className="text-sm font-medium text-text-primary">{opt.name}</span>
                {opt.detail && <span className="truncate text-xs text-text-secondary">{opt.detail} · {opt.kind}</span>}
              </button>
            </li>
          ))}
          {!searching && !error && options.length === 0 && debounced.trim().length >= 2 && (
            <li className="px-3 py-2 text-xs text-text-secondary">Sin localidades para ese texto.</li>
          )}
        </ul>
      )}
    </div>
  );
}

type Selection = { kind: "incident" | "camera" | "control"; id: string } | null;

export function RoutesView({ origin, destination }: { origin: string; destination: string }) {
  const [originText, setOriginText] = useState(origin);
  const [destText, setDestText] = useState(destination);
  const [originPlace, setOriginPlace] = useState<RoutePlace | null>(null);
  const [destPlace, setDestPlace] = useState<RoutePlace | null>(null);
  const [route, setRoute] = useState<RoutePath | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [corridor, setCorridor] = useState<CorridorData | null>(null);
  const [corridorLoading, setCorridorLoading] = useState(false);
  const [selected, setSelected] = useState<Selection>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const calcCtrlRef = useRef<AbortController | null>(null);

  const styleUrl = process.env.NEXT_PUBLIC_MAP_STYLE_URL || DEFAULT_STYLE;

  // --- Map: dedicated instance with route line + corridor layers ---
  // The container only mounts once a route exists, so init runs when the
  // route first appears (not on page mount). The map is created once and
  // updated via setData afterwards.
  useEffect(() => {
    if (!route || !containerRef.current || mapRef.current) return;
    try {
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: styleUrl,
        center: [-3.7, 40.2],
        zoom: 5,
        attributionControl: false,
      });
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      map.addControl(
        new maplibregl.AttributionControl({
          compact: true,
          customAttribution:
            '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors · Trazado: <a href="https://router.project-osrm.org/" target="_blank" rel="noopener">OSRM</a> · Lugares: <a href="https://photon.komoot.io/" target="_blank" rel="noopener">Photon</a>',
        }),
        "bottom-right",
      );
      map.on("load", () => {
        const empty = { type: "FeatureCollection", features: [] } as unknown as GeoJSON.FeatureCollection;
        map.addSource("route-src", { type: "geojson", data: empty });
        map.addSource("route-incidents-src", { type: "geojson", data: empty, cluster: true, clusterRadius: 48, clusterMaxZoom: 13 });
        map.addSource("route-cameras-src", { type: "geojson", data: empty, cluster: true, clusterRadius: 52, clusterMaxZoom: 13 });
        map.addSource("route-controls-src", { type: "geojson", data: empty, cluster: true, clusterRadius: 52, clusterMaxZoom: 13 });
        map.addLayer({ id: "route-line", type: "line", source: "route-src", paint: { "line-color": "#FF6B35", "line-width": 4, "line-opacity": 0.9 } });
        map.addLayer({ id: "route-line-glow", type: "line", source: "route-src", paint: { "line-color": "#FF6B35", "line-width": 9, "line-opacity": 0.25 } });
        const dot = (id: string, source: string, color: string) => {
          map.addLayer({ id: `${id}-clusters`, type: "circle", source, filter: ["has", "point_count"], paint: { "circle-color": "#1A2230", "circle-stroke-color": color, "circle-stroke-width": 2, "circle-radius": ["step", ["get", "point_count"], 14, 20, 18, 100, 23] } });
          map.addLayer({ id: `${id}-count`, type: "symbol", source, filter: ["has", "point_count"], layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 10 }, paint: { "text-color": "#F1F5F9" } });
          map.addLayer({ id: `${id}-points`, type: "circle", source, filter: ["!", ["has", "point_count"]], paint: { "circle-color": color, "circle-radius": 6, "circle-stroke-color": "#0B0E12", "circle-stroke-width": 2 } });
        };
        dot("r-inc", "route-incidents-src", "#EF4444");
        dot("r-cam", "route-cameras-src", "#38BDF8");
        dot("r-ctl", "route-controls-src", "#A78BFA");
        for (const layer of ["r-inc-points", "r-cam-points", "r-ctl-points"]) {
          map.on("mouseenter", layer, () => { map.getCanvas().style.cursor = "pointer"; });
          map.on("mouseleave", layer, () => { map.getCanvas().style.cursor = ""; });
        }
        setMapReady(true);
      });
      mapRef.current = map;
    } catch {
      // Map stays unusable; lists still work.
    }
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [styleUrl, route]);

  const routeCoords = useMemo<Array<[number, number]>>(() => {
    const raw = route?.geometry.coordinates;
    if (!Array.isArray(raw)) return [];
    return raw.filter((pt): pt is [number, number] => Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1]));
  }, [route]);

  // Push route + corridor markers into the map.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const setData = (source: string, features: Array<{ lng: number; lat: number; id: string; color: string }>) => {
      try {
        (map.getSource(source) as maplibregl.GeoJSONSource | undefined)?.setData({
          type: "FeatureCollection",
          features: features.map((f) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [f.lng, f.lat] },
            properties: { id: f.id, color: f.color },
          })),
        } as unknown as GeoJSON.FeatureCollection);
      } catch { /* transient style state */ }
    };
    setData("route-src", []);
    try {
      (map.getSource("route-src") as maplibregl.GeoJSONSource | undefined)?.setData({
        type: "FeatureCollection",
        features: routeCoords.length >= 2 ? [{ type: "Feature", geometry: { type: "LineString", coordinates: routeCoords }, properties: {} }] : [],
      } as unknown as GeoJSON.FeatureCollection);
    } catch { /* transient style state */ }
    setData("route-incidents-src", (corridor?.incidents.matches ?? []).map((m) => ({ ...m.point, id: m.item.id, color: "#EF4444" })));
    setData("route-cameras-src", (corridor?.cameras.matches ?? []).map((m) => ({ ...m.point, id: m.item.id, color: "#38BDF8" })));
    setData("route-controls-src", (corridor?.controls.matches ?? []).map((m) => ({ ...m.point, id: m.item.id, color: "#A78BFA" })));
    if (routeCoords.length >= 2) {
      try {
        const bounds = new maplibregl.LngLatBounds();
        for (const c of routeCoords) bounds.extend(c);
        map.fitBounds(bounds, { padding: 60, maxZoom: 10, duration: 600 });
      } catch { /* ignore */ }
    }
  }, [routeCoords, corridor, mapReady]);

  // Click on corridor markers → select.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const defs = [
      { layer: "r-inc-points", kind: "incident" },
      { layer: "r-cam-points", kind: "camera" },
      { layer: "r-ctl-points", kind: "control" },
    ] as const;
    const cleanups: Array<() => void> = [];
    for (const { layer, kind } of defs) {
      const handler = (e: maplibregl.MapMouseEvent) => {
        const features = (e as unknown as { features?: Array<{ properties?: Record<string, unknown> }> }).features;
        const id = features?.[0]?.properties?.["id"];
        if (typeof id === "string" && id) setSelected({ kind, id });
      };
      try {
        map.on("click", layer, handler as (e: maplibregl.MapMouseEvent) => void);
        cleanups.push(() => {
          try {
            map.off("click", layer, handler as (e: maplibregl.MapMouseEvent) => void);
          } catch { /* ignore */ }
        });
      } catch { /* layer missing */ }
    }
    return () => {
      for (const fn of cleanups) fn();
    };
  }, [mapReady]);

  // Selection → fly to the marker.
  const flyTo = useCallback((lng: number, lat: number) => {
    const map = mapRef.current;
    if (map) map.easeTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 9), duration: 500 });
  }, []);

  const selectedDetail = useMemo(() => {
    if (!selected || !corridor) return null;
    if (selected.kind === "incident") {
      const m = corridor.incidents.matches.find((x) => x.item.id === selected.id);
      return m ? { ...m, title: m.item.title, sub: `${m.item.road} · ${formatCategory(m.item.category)}` } : null;
    }
    if (selected.kind === "camera") {
      const m = corridor.cameras.matches.find((x) => x.item.id === selected.id);
      return m ? { ...m, title: m.item.name, sub: m.item.road } : null;
    }
    const m = corridor.controls.matches.find((x) => x.item.id === selected.id);
    return m ? { ...m, title: m.item.name, sub: `${m.item.road} · ${formatSpeedControlKind(m.item.kind)}` } : null;
  }, [selected, corridor]);

  useEffect(() => {
    if (selectedDetail) flyTo(selectedDetail.point.lng, selectedDetail.point.lat);
  }, [selectedDetail, flyTo]);

  const swap = () => {
    setOriginText(destText);
    setDestText(originText);
    setOriginPlace(destPlace);
    setDestPlace(originPlace);
    setSelected(null);
  };

  const calculate = useCallback(async () => {
    if (!originPlace || !destPlace || calculating) return;
    calcCtrlRef.current?.abort();
    const ctrl = new AbortController();
    calcCtrlRef.current = ctrl;
    setCalculating(true);
    setRouteError(null);
    setRoute(null);
    setCorridor(null);
    setSelected(null);
    const res = await getRoute(
      { lon: originPlace.lon, lat: originPlace.lat },
      { lon: destPlace.lon, lat: destPlace.lat },
      ctrl.signal,
    ).catch((err) => {
      if (ctrl.signal.aborted) return null;
      return { route: null as null, error: err instanceof Error ? err.message : "No se pudo calcular la ruta" };
    });
    if (res === null) return; // superseded by a newer calculation
    setCalculating(false);
    if (!res.route) {
      setRouteError(res.error ?? "El proveedor no devolvió trazado para esas ubicaciones.");
      return;
    }
    setRoute(res.route);
    // Corridor context: real catalogues filtered spatially around the geometry.
    setCorridorLoading(true);
    try {
      const [inc, cam, ctl] = await Promise.all([
        loadAllIncidentsForMap(5000, ctrl.signal),
        loadAllCameras(2000, ctrl.signal),
        loadAllSpeedControls(2000, ctrl.signal),
      ]);
      if (ctrl.signal.aborted) return;
      const coords = (res.route.geometry.coordinates as Array<[number, number]>).filter(
        (pt) => Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1]),
      );
      // Official context only from live API records: demo fixtures on any
      // catalogue are excluded by buildCorridor (never shown as official).
      const incidents = buildCorridor<Incident>({ items: inc.incidents, mode: inc.mode, isDemoFallback: inc.isDemoFallback, isTruncated: inc.isTruncated, apiError: inc.apiError, total: inc.total }, coords, (i) => {
        const p = getIncidentMarkerPoint(i);
        return p ? { lng: p.lng, lat: p.lat } : null;
      });
      const cameras = buildCorridor<Camera>({ items: cam.cameras, mode: cam.mode, isDemoFallback: cam.isDemoFallback, isTruncated: cam.isTruncated, apiError: cam.apiError, total: cam.total }, coords, (c) => {
        const p = getCameraMarkerPoint(c);
        return p ? { lng: p.lng, lat: p.lat } : null;
      });
      const controls = buildCorridor<SpeedControl>({ items: ctl.controls, mode: ctl.mode, isDemoFallback: ctl.isDemoFallback, isPartial: ctl.isPartial, isTruncated: ctl.isTruncated, apiError: ctl.apiError, total: ctl.total }, coords, (c) => {
        const p = getSpeedControlMarkerPoint(c);
        return p ? { lng: p.lng, lat: p.lat } : null;
      });
      setCorridor({ incidents, cameras, controls });
    } catch (err) {
      if (ctrl.signal.aborted) return;
      const failure = {
        matches: [],
        availability: {
          available: false, partial: false, truncated: false,
          error: err instanceof Error ? err.message : "No se pudo cargar el contexto del trayecto",
          total: 0,
        },
      };
      setCorridor({ incidents: failure, cameras: { ...failure }, controls: { ...failure } });
    } finally {
      if (!ctrl.signal.aborted) setCorridorLoading(false);
    }
  }, [originPlace, destPlace, calculating]);

  useEffect(() => () => calcCtrlRef.current?.abort(), []);

  const corridorCount = corridor ? corridor.incidents.matches.length + corridor.cameras.matches.length + corridor.controls.matches.length : 0;

  // Per-category availability summary for the corridor banner. Unavailable
  // catalogues are named (never presented as empty proof); partial ones are
  // flagged so counts are read as lower bounds.
  const corridorNotice = useMemo(() => {
    if (!corridor) return null;
    const names: Record<"incidents" | "cameras" | "controls", string> = {
      incidents: "incidencias",
      cameras: "cámaras",
      controls: "controles",
    };
    const unavailable = (Object.keys(names) as Array<keyof typeof names>).filter(
      (k) => !corridor[k].availability.available,
    );
    const partial = (Object.keys(names) as Array<keyof typeof names>).filter(
      (k) => corridor[k].availability.available && corridor[k].availability.partial,
    );
    if (unavailable.length === 0 && partial.length === 0) return null;
    const bits: string[] = [];
    if (unavailable.length > 0) {
      const reasons = unavailable
        .map((k) => `${names[k]} (${corridor[k].availability.error ?? "sin respuesta"})`)
        .join(" · ");
      bits.push(`sin información oficial de ${reasons}`);
    }
    if (partial.length > 0) {
      bits.push(`carga incompleta de ${partial.map((k) => names[k]).join(", ")}: los recuentos son mínimos, no totales`);
    }
    return bits.join(" · ");
  }, [corridor]);

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">Planificación</p>
        <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">
          Rutas por carretera
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
          Elige dos localidades, calcula el trazado real por carretera y consulta las incidencias, cámaras y
          controles oficiales próximos al recorrido. Trazado y distancias los calcula un proveedor de rutas;
          el contexto del trayecto procede de los datos oficiales de Nomecontroles.
        </p>
      </div>

      <Panel>
        <PanelHeader title="Origen y destino" description="Busca localidades y selecciónalas de la lista. Sin geocodificación no hay cálculo." />
        <div className="space-y-4 p-4 sm:p-5">
          <div className="grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-start">
            <PlaceField label="Origen" text={originText} onText={setOriginText} place={originPlace} onPick={setOriginPlace} />
            <button
              type="button"
              onClick={swap}
              aria-label="Intercambiar origen y destino"
              title="Intercambiar origen y destino"
              className="mt-6 inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
            >
              <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <PlaceField label="Destino" text={destText} onText={setDestText} place={destPlace} onPick={setDestPlace} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={calculate}
              disabled={!originPlace || !destPlace || calculating}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand px-5 text-sm font-semibold text-[#11161C] transition-colors hover:bg-brand-soft disabled:opacity-50"
            >
              {calculating ? <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RouteIcon className="h-4 w-4" aria-hidden="true" />}
              {calculating ? "Calculando…" : "Calcular ruta"}
            </button>
            {(!originPlace || !destPlace) && (
              <p className="text-xs text-text-secondary">Selecciona una localidad de la lista en origen y destino.</p>
            )}
          </div>
          {routeError && (
            <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
              <span>No se pudo calcular la ruta: {routeError}</span>
            </div>
          )}
        </div>
      </Panel>

      {route && (
        <Panel>
          <div className="border-b border-border px-4 py-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">Trazado calculado</p>
                <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-text-primary">
                  {originPlace?.name} → {destPlace?.name}
                </h2>
              </div>
              <div className="flex items-center gap-4 text-sm">
                <span className="font-display text-2xl font-semibold text-brand">{formatRouteDistance(route.distanceM)}</span>
                <span className="text-text-secondary">≈ {formatRouteDuration(route.durationS)} en coche</span>
              </div>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-text-secondary">
              Distancia y duración estimadas por el proveedor de rutas para este trazado (no son mediciones oficiales).
              Fuente del trazado: {route.source.name}.
            </p>
          </div>
          <div className="p-4 sm:p-5">
            <div ref={containerRef} className="h-[380px] w-full overflow-hidden rounded-lg border border-border-subtle md:h-[480px]" role="application" aria-label="Mapa del trayecto calculado" />
          </div>
        </Panel>
      )}

      {(corridorLoading || corridor) && (
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-information" aria-hidden="true" />
            <span>
              Contexto a menos de {(ROUTE_CORRIDOR_M / 1000).toLocaleString("es-ES")} km del trazado, calculado espacialmente por Nomecontroles.
              Proximidad no significa que el elemento esté en tu calzada ni que bloquee la ruta.
              {corridorNotice && <> <span className="text-warning">Atención: {corridorNotice}.</span></>}
            </span>
          </div>

          {corridorLoading && !corridor && (
            <Panel>
              <div className="space-y-3 p-4 sm:p-5" role="status" aria-label="Cargando contexto del trayecto">
                {[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-lg bg-surface-raised/60" />)}
                <p className="text-xs text-text-secondary">Buscando incidencias, cámaras y controles próximos al trazado…</p>
              </div>
            </Panel>
          )}

          {corridor && (
            <>
              <p className="text-xs text-text-secondary" role="status">
                {![corridor.incidents, corridor.cameras, corridor.controls].every((c) => c.availability.available)
                  ? "No se puede concluir el contexto del trayecto: algún catálogo no está disponible (ver avisos)."
                  : corridorCount === 0
                    ? "Ningún elemento oficial a menos de 5 km del trazado en los catálogos cargados."
                    : `${corridorCount} elemento${corridorCount === 1 ? "" : "s"} próximos al trazado.`}</p>

              {selectedDetail && (
                <Panel className="border-brand/25">
                  <div className="p-4 sm:p-5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-text-primary">{selectedDetail.title}</p>
                        <p className="mt-0.5 text-xs text-text-secondary">{selectedDetail.sub} · a {formatDistance(selectedDetail.distanceM)} del trazado</p>
                      </div>
                      <button type="button" onClick={() => setSelected(null)} aria-label="Cerrar detalle" className="rounded p-1 text-text-secondary hover:text-text-primary">
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </Panel>
              )}

              <div className="grid gap-5 lg:grid-cols-3">
                <Panel>
                  <PanelHeader
                    title={corridor.incidents.availability.available ? `Incidencias próximas (${corridor.incidents.matches.length})` : "Incidencias: no disponibles"}
                    description="Oficiales DGT. Cercanía ≠ corte de tu ruta."
                  />
                  {!corridor.incidents.availability.available ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Catálogo de incidencias no disponible{corridor.incidents.availability.error ? `: ${corridor.incidents.availability.error}` : ""}. No se puede concluir si hay elementos próximos.</p>
                  ) : corridor.incidents.availability.partial ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Carga incompleta ({corridor.incidents.matches.length} de {corridor.incidents.availability.total} cargadas): puede haber más elementos próximos.</p>
                  ) : corridor.incidents.matches.length === 0 ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Sin incidencias próximas al trazado.</p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {corridor.incidents.matches.slice(0, 20).map(({ item: incident, distanceM, point }) => (
                        <li key={incident.id} className="px-4 py-3 sm:px-5">
                          <div className="flex items-start justify-between gap-2">
                            <button type="button" onClick={() => { setSelected({ kind: "incident", id: incident.id }); flyTo(point.lng, point.lat); }} className="text-left text-sm font-medium text-text-primary hover:text-brand">
                              {incident.title}
                            </button>
                            <SeverityBadge severity={incident.severity} />
                          </div>
                          <p className="mt-0.5 text-xs text-text-secondary">{incident.road} · {incident.province || incident.location || "—"} · a {formatDistance(distanceM)} del trazado</p>
                          <div className="mt-1.5 flex items-center gap-3 text-xs">
                            <Link href={`/incidencias/${encodeURIComponent(incident.id)}`} className="font-medium text-brand hover:text-brand-soft">Detalle</Link>
                            <FreshnessLabel freshness={incident.freshness} updatedAt={incident.observedAt ?? ""} sourceName={incident.source.name} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>

                <Panel>
                  <PanelHeader
                    title={corridor.cameras.availability.available ? `Cámaras próximas (${corridor.cameras.matches.length})` : "Cámaras: no disponibles"}
                    description="Catálogo DGT. Estado operativo desconocido."
                  />
                  {!corridor.cameras.availability.available ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Catálogo de cámaras no disponible{corridor.cameras.availability.error ? `: ${corridor.cameras.availability.error}` : ""}. No se puede concluir si hay elementos próximos.</p>
                  ) : corridor.cameras.availability.partial ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Carga incompleta ({corridor.cameras.matches.length} de {corridor.cameras.availability.total} cargadas): puede haber más elementos próximos.</p>
                  ) : corridor.cameras.matches.length === 0 ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Sin cámaras próximas al trazado.</p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {corridor.cameras.matches.slice(0, 20).map(({ item: camera, distanceM, point }) => (
                        <li key={camera.id} className="px-4 py-3 sm:px-5">
                          <div className="flex items-start justify-between gap-2">
                            <button type="button" onClick={() => { setSelected({ kind: "camera", id: camera.id }); flyTo(point.lng, point.lat); }} className="text-left text-sm font-medium text-text-primary hover:text-brand">
                              {camera.name}
                            </button>
                            <CameraStatusBadge status={camera.status} />
                          </div>
                          <p className="mt-0.5 text-xs text-text-secondary">{camera.road} · {camera.province || "—"} · a {formatDistance(distanceM)} del trazado</p>
                          <div className="mt-1.5 text-xs">
                            <Link href={`/camaras?camara=${encodeURIComponent(camera.id)}`} className="font-medium text-brand hover:text-brand-soft">Ver cámara</Link>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>

                <Panel>
                  <PanelHeader
                    title={corridor.controls.availability.available ? `Controles próximos (${corridor.controls.matches.length})` : "Controles: no disponibles"}
                    description="Cabinas y tramos publicados. No son radares confirmados."
                  />
                  {!corridor.controls.availability.available ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Catálogo de controles no disponible{corridor.controls.availability.error ? `: ${corridor.controls.availability.error}` : ""}. No se puede concluir si hay elementos próximos.</p>
                  ) : corridor.controls.availability.partial ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Carga incompleta ({corridor.controls.matches.length} de {corridor.controls.availability.total} cargadas): puede haber más elementos próximos.</p>
                  ) : corridor.controls.matches.length === 0 ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Sin controles publicados próximos al trazado.</p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {corridor.controls.matches.slice(0, 20).map(({ item: control, distanceM, point }) => (
                        <li key={control.id} className="px-4 py-3 sm:px-5">
                          <div className="flex items-start justify-between gap-2">
                            <button type="button" onClick={() => { setSelected({ kind: "control", id: control.id }); flyTo(point.lng, point.lat); }} className="text-left text-sm font-medium text-text-primary hover:text-brand">
                              {control.name}
                            </button>
                            <span className="shrink-0 rounded-md border border-border bg-surface-raised px-2 py-1 text-[11px] text-text-secondary">{formatSpeedControlKind(control.kind)}</span>
                          </div>
                          <p className="mt-0.5 text-xs text-text-secondary">{control.road} · {control.province || "—"} · a {formatDistance(distanceM)} del trazado</p>
                          <div className="mt-1.5 text-xs">
                            <Link href={`/controles?control=${encodeURIComponent(control.id)}`} className="font-medium text-brand hover:text-brand-soft">Ver ficha</Link>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>
            </>
          )}
        </div>
      )}

      {!route && !calculating && (
        <Panel>
          <EmptyState
            title="Aún no hay ruta calculada"
            description="Busca y selecciona origen y destino en las listas de localidades y pulsa «Calcular ruta». No se muestra ningún trazado de ejemplo."
          />
        </Panel>
      )}

      <p className="pb-2 text-center text-xs text-text-secondary">
        Trazado y estimaciones: proveedor de rutas por carretera. Contexto del trayecto: datos oficiales DGT vía Nomecontroles.
        La proximidad al trazado no implica afección a tu circulación.
      </p>
    </div>
  );
}

export function RouteCorridorIcon({ kind }: { kind: "incident" | "camera" | "control" }) {
  if (kind === "incident") return <AlertTriangle className="h-4 w-4 text-brand" aria-hidden="true" />;
  if (kind === "camera") return <CameraIcon className="h-4 w-4 text-information" aria-hidden="true" />;
  return <Gauge className="h-4 w-4 text-[#A78BFA]" aria-hidden="true" />;
}
