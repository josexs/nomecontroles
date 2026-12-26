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
  X,
  Info,
  RefreshCw,
} from "lucide-react";
import { EmptyState } from "@/components/ui/panel";
import { SeverityBadge, CameraStatusBadge, FreshnessLabel } from "@/components/ui/status";
import { formatCategory } from "@/lib/utils";
import { formatDistance } from "@/lib/geo";
import { getPlaces, getRoute, formatRouteDistance, formatRouteDuration, type RoutePlace, type RoutePath } from "@/lib/routing";
import { buildCorridor, ROUTE_CORRIDOR_M, type CorridorMatch, type CorridorAvailability } from "@/lib/route-geo";
import { RouteMapController } from "@/lib/route-map";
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
          {error && !searching && <li className="px-3 py-2 text-xs text-warning">No se pudieron cargar sugerencias ahora mismo.</li>}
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
  const controllerRef = useRef<RouteMapController | null>(null);
  if (!controllerRef.current) controllerRef.current = new RouteMapController();
  const [, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const calcCtrlRef = useRef<AbortController | null>(null);

  const styleUrl = process.env.NEXT_PUBLIC_MAP_STYLE_URL || DEFAULT_STYLE;

  // --- Map: single instance, decoupled from route changes ---
  // The container is always mounted, so the map is created once per style
  // and route recalculations only push data (never recreate the instance).
  // Readiness is tracked per instance by the controller: a fresh instance
  // starts unready and earns its own `load` (no stuck ready state).
  useEffect(() => {
    const node = containerRef.current;
    const controller = controllerRef.current;
    if (!node || !controller) return;
    setMapError(null);
    try {
      controller.attach(
        node,
        styleUrl,
        (container, style) => {
          const map = new maplibregl.Map({
            container,
            style,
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
          return map;
        },
        {
          onSelect: (kind, id) => setSelected({ kind, id }),
          onReady: setMapReady,
        },
      );
    } catch {
      // WebGL/context creation can fail (headless, no GPU, unsupported browser).
      // Keep the rest of the page usable; show a non-fake fallback.
      controller.dispose();
      setMapReady(false);
      setMapError("El mapa no está disponible en este navegador o entorno. Puedes seguir consultando la ruta y el contexto del trayecto en los paneles inferiores.");
    }
    return () => controller.dispose();
  }, [styleUrl]);

  const routeCoords = useMemo<Array<[number, number]>>(() => {
    const raw = route?.geometry.coordinates;
    if (!Array.isArray(raw)) return [];
    return raw.filter((pt): pt is [number, number] => Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1]));
  }, [route]);

  // Push route + corridor into the map. The controller stores data pushed
  // before readiness and applies it on `load`; recalculations reuse the
  // same instance (no destroy/recreate, no readiness staleness).
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    controller.setRouteData(routeCoords);
    if (routeCoords.length >= 2) controller.fitTo(routeCoords);
  }, [routeCoords]);
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    controller.setCorridorData({
      incidents: (corridor?.incidents.matches ?? []).map((m) => ({ ...m.point, id: m.item.id })),
      cameras: (corridor?.cameras.matches ?? []).map((m) => ({ ...m.point, id: m.item.id })),
      controls: (corridor?.controls.matches ?? []).map((m) => ({ ...m.point, id: m.item.id })),
    });
  }, [corridor]);

  // Selection → fly to the marker (no-op until an instance is ready).
  const flyTo = useCallback((lng: number, lat: number) => {
    controllerRef.current?.focus(lng, lat, 9);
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
    <div className="mx-auto max-w-[1600px] space-y-6 px-4 py-5 sm:px-6 sm:py-6">
      {/* HERO */}
      <section className="relative overflow-hidden rounded-[28px] border border-white/[0.08] bg-[#0A1017]">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_70%_at_85%_0%,rgba(34,197,94,0.10),transparent_55%),radial-gradient(ellipse_45%_55%_at_0%_80%,rgba(255,107,53,0.10),transparent_55%)]" aria-hidden />
        <div className="pointer-events-none absolute inset-0 opacity-[0.08]" style={{backgroundImage:'linear-gradient(rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px)', backgroundSize:'48px 48px'}} aria-hidden />
        <div className="relative grid gap-6 px-5 py-7 sm:px-7 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
          <div>
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-success">
              <span className="h-px w-5 bg-success/70" aria-hidden />
              Exploración de rutas
            </p>
            <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-text-primary sm:text-5xl">
              Cada recorrido tiene <span className="text-text-secondary">su camino</span>
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
              Calcula un trazado real por carretera entre dos localidades y consulta incidencias, cámaras y controles oficiales publicados cerca del recorrido. No es navegación en tiempo real.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-3">
            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4 backdrop-blur-sm">
              <p className="text-[10px] uppercase tracking-[0.16em] text-text-secondary">Trazado</p>
              <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary">{route ? formatRouteDistance(route.distanceM) : "—"}</p>
              <p className="mt-1 text-[11px] text-text-secondary">{route ? `≈ ${formatRouteDuration(route.durationS)}` : "Distancia estimada"}</p>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4 backdrop-blur-sm">
              <p className="text-[10px] uppercase tracking-[0.16em] text-text-secondary">Contexto</p>
              <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary">{corridor ? String(corridorCount) : "—"}</p>
              <p className="mt-1 text-[11px] text-text-secondary">Elementos cerca del trazado</p>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4 backdrop-blur-sm col-span-2 sm:col-span-1">
              <p className="text-[10px] uppercase tracking-[0.16em] text-text-secondary">Radio</p>
              <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary">{(ROUTE_CORRIDOR_M / 1000).toLocaleString("es-ES")} km</p>
              <p className="mt-1 text-[11px] text-text-secondary">Corredor de proximidad</p>
            </div>
          </div>
        </div>
      </section>

      {/* PLANNER */}
      <div className="rounded-3xl border border-white/[0.07] bg-surface/60 backdrop-blur-sm">
        <div className="border-b border-white/[0.06] px-5 py-4">
          <div className="flex items-center gap-2">
            <RouteIcon className="h-4 w-4 text-brand" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-text-primary">Planificar recorrido</h2>
          </div>
          <p className="mt-1 text-sm text-text-secondary">Busca localidades y selecciónalas de la lista. El cálculo usa un proveedor externo de rutas por carretera.</p>
        </div>
        <div className="space-y-4 p-5">
          <div className="grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-start">
            <PlaceField label="Origen" text={originText} onText={setOriginText} place={originPlace} onPick={setOriginPlace} />
            <button
              type="button"
              onClick={swap}
              aria-label="Intercambiar origen y destino"
              title="Intercambiar origen y destino"
              className="mt-6 inline-flex h-10 w-10 items-center justify-center self-start rounded-xl border border-white/[0.10] bg-white/[0.03] text-text-secondary transition-colors hover:bg-white/[0.06] hover:text-text-primary"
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
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand px-5 text-sm font-semibold text-[#14110F] transition-colors hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-50"
            >
              {calculating ? <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RouteIcon className="h-4 w-4" aria-hidden="true" />}
              {calculating ? "Calculando…" : "Calcular ruta"}
            </button>
            {(!originPlace || !destPlace) && (
              <p className="text-xs text-text-secondary">Selecciona una localidad de la lista en origen y destino.</p>
            )}
            {route && originPlace && destPlace && !calculating && (
              <p className="text-xs text-text-secondary">
                <span className="text-text-primary/80">{originPlace.name}</span> → <span className="text-text-primary/80">{destPlace.name}</span>
              </p>
            )}
          </div>
          {routeError && (
            <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
              <span><span className="font-medium text-text-primary">No se pudo calcular la ruta.</span> Comprueba la conexión o inténtalo de nuevo en unos minutos.</span>
            </div>
          )}
        </div>
      </div>

      {/* MAP + SUMMARY */}
      <div className="grid gap-6 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <div className="overflow-hidden rounded-3xl border border-white/[0.07] bg-surface/40 backdrop-blur-sm">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">Mapa del trayecto</p>
                <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-text-primary">
                  {route && originPlace && destPlace ? <>{originPlace.name} <span className="text-text-secondary">→</span> {destPlace.name}</> : "Visualización geográfica"}
                </h2>
                <p className="mt-1 text-sm text-text-secondary">
                  {route ? "Trazado calculado y elementos oficiales próximos al corredor." : "El trazado y los elementos próximos aparecerán aquí al calcular una ruta."}
                </p>
              </div>
              {route && (
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <span className="rounded-full border border-brand/20 bg-brand/[0.08] px-3 py-1.5 font-display text-lg font-semibold text-brand">{formatRouteDistance(route.distanceM)}</span>
                  <span className="text-text-secondary">≈ {formatRouteDuration(route.durationS)} en coche</span>
                </div>
              )}
            </div>
            <div className="p-4 sm:p-5">
              <div className="relative">
                <div ref={containerRef} className="h-[420px] w-full overflow-hidden rounded-2xl border border-white/[0.07] bg-[#0A1017] md:h-[560px]" role="application" aria-label="Mapa del trayecto calculado" />
                {mapError && (
                  <div className="absolute inset-0 flex items-center justify-center rounded-2xl border border-white/[0.08] bg-[#0A1017]/92 p-6">
                    <div className="max-w-md text-center">
                      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-warning/[0.12] text-warning">
                        <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <p className="font-display text-base font-semibold text-text-primary">Mapa no disponible</p>
                      <p className="mt-2 text-sm leading-relaxed text-text-secondary">{mapError}</p>
                    </div>
                  </div>
                )}
              </div>
              {route && (
                <p className="mt-3 text-xs leading-relaxed text-text-secondary">
                  Distancia y duración estimadas por el proveedor de rutas (no mediciones oficiales). Fuente del trazado: {route.source.name}. La proximidad al trazado no implica afección a la circulación.
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-5 xl:col-span-4">
          <div className="rounded-3xl border border-white/[0.07] bg-surface/50 backdrop-blur-sm p-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">Resumen del recorrido</p>
            {!route ? (
              <p className="mt-3 text-sm leading-relaxed text-text-secondary">Calcula una ruta para ver distancia, duración estimada y contexto oficial cercano.</p>
            ) : (
              <div className="mt-4 space-y-4">
                <div>
                  <p className="text-sm text-text-secondary">Origen</p>
                  <p className="mt-1 text-sm font-medium text-text-primary">{originPlace?.name ?? (originText || "—")}</p>
                </div>
                <div>
                  <p className="text-sm text-text-secondary">Destino</p>
                  <p className="mt-1 text-sm font-medium text-text-primary">{destPlace?.name ?? (destText || "—")}</p>
                </div>
                <div className="grid grid-cols-2 gap-3 border-t border-white/[0.06] pt-4">
                  <div>
                    <p className="text-[11px] uppercase tracking-[0.12em] text-text-secondary">Distancia</p>
                    <p className="mt-1 font-display text-2xl font-semibold text-text-primary">{formatRouteDistance(route.distanceM)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-[0.12em] text-text-secondary">Duración estimada</p>
                    <p className="mt-1 font-display text-2xl font-semibold text-text-primary">{formatRouteDuration(route.durationS)}</p>
                  </div>
                </div>
                <p className="text-xs text-text-secondary">Estimación del proveedor de rutas para este trazado. No es medición oficial ni navegación en tiempo real.</p>
              </div>
            )}
          </div>

          {selectedDetail && (
            <div className="rounded-3xl border border-brand/20 bg-brand/[0.04] p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand">Elemento seleccionado</p>
                  <p className="mt-2 text-sm font-medium text-text-primary">{selectedDetail.title}</p>
                  <p className="mt-1 text-xs text-text-secondary">{selectedDetail.sub}</p>
                  <p className="mt-2 text-xs text-text-secondary">A {formatDistance(selectedDetail.distanceM)} del trazado (proximidad, no afección confirmada).</p>
                </div>
                <button type="button" onClick={() => setSelected(null)} aria-label="Cerrar detalle" className="rounded-lg p-1.5 text-text-secondary hover:bg-white/[0.06] hover:text-text-primary">
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          <div className="rounded-3xl border border-white/[0.07] bg-surface/40 p-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">Cómo leer este contexto</p>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-text-secondary">
              <li>El corredor usa un radio de {(ROUTE_CORRIDOR_M / 1000).toLocaleString("es-ES")} km alrededor del trazado.</li>
              <li>La proximidad es espacial: no confirma corte, afección ni presencia en tu carril.</li>
              <li>Incidencias, cámaras y controles proceden de catálogos oficiales DGT cargados por Nomecontroles.</li>
            </ul>
          </div>
        </div>
      </div>

      {/* CORRIDOR RESULTS */}
      {(corridorLoading || corridor) && (
        <div className="space-y-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand"><span className="h-px w-5 bg-brand/70" aria-hidden />Contexto del trayecto</p>
              <h2 className="mt-3 font-display text-2xl font-semibold tracking-tight text-text-primary">Elementos próximos al recorrido</h2>
              <p className="mt-2 text-sm text-text-secondary">Contexto oficial dentro de {(ROUTE_CORRIDOR_M / 1000).toLocaleString("es-ES")} km del trazado. Proximidad no implica afección.</p>
            </div>
            {corridor && (
              <p className="text-xs text-text-secondary" role="status">
                {![corridor.incidents, corridor.cameras, corridor.controls].every((c) => c.availability.available)
                  ? "Contexto incompleto: algún catálogo no está disponible."
                  : corridorCount === 0
                    ? "Ningún elemento oficial cercano en los catálogos cargados."
                    : `${corridorCount} elemento${corridorCount === 1 ? "" : "s"} próximos.`}
              </p>
            )}
          </div>

          {corridorNotice && (
            <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary" role="status">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
              <span><span className="font-medium text-text-primary">Aviso:</span> {corridorNotice}.</span>
            </div>
          )}

          {corridorLoading && !corridor && (
            <div className="rounded-3xl border border-white/[0.07] bg-surface/40 p-5" role="status" aria-label="Cargando contexto del trayecto">
              <div className="space-y-3">
                {[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-white/[0.04]" />)}
              </div>
              <p className="mt-3 text-xs text-text-secondary">Buscando incidencias, cámaras y controles próximos al trazado…</p>
            </div>
          )}

          {corridor && (
            <div className="grid gap-5 lg:grid-cols-3">
              <div className="overflow-hidden rounded-3xl border border-white/[0.07] bg-surface/40">
                <div className="border-b border-white/[0.06] px-5 py-4">
                  <p className="font-display text-base font-semibold text-text-primary">{corridor.incidents.availability.available ? `Incidencias próximas (${corridor.incidents.matches.length})` : "Incidencias: no disponibles"}</p>
                  <p className="mt-1 text-xs text-text-secondary">Oficiales DGT. Cercanía no implica corte.</p>
                </div>
                {!corridor.incidents.availability.available ? (
                  <p className="px-5 py-4 text-sm text-text-secondary">Catálogo de incidencias no disponible{corridor.incidents.availability.error ? `: ${corridor.incidents.availability.error}` : ""}. No se puede concluir si hay elementos próximos.</p>
                ) : corridor.incidents.availability.partial ? (
                  <p className="px-5 py-4 text-sm text-text-secondary">Carga incompleta ({corridor.incidents.matches.length} de {corridor.incidents.availability.total} cargadas): puede haber más elementos próximos.</p>
                ) : corridor.incidents.matches.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-text-secondary">Sin incidencias próximas al trazado.</p>
                ) : (
                  <ul className="divide-y divide-white/[0.06]">
                    {corridor.incidents.matches.slice(0, 20).map(({ item: incident, distanceM, point }) => (
                      <li key={incident.id} className="px-5 py-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <button type="button" onClick={() => { setSelected({ kind: "incident", id: incident.id }); flyTo(point.lng, point.lat); }} className="text-left text-sm font-medium text-text-primary hover:text-brand">
                            {incident.title}
                          </button>
                          <SeverityBadge severity={incident.severity} />
                        </div>
                        <p className="mt-1 text-xs text-text-secondary">{incident.road} · {incident.province || incident.location || "—"} · a {formatDistance(distanceM)}</p>
                        <div className="mt-2 flex items-center gap-3 text-xs">
                          <Link href={`/incidencias/${encodeURIComponent(incident.id)}`} className="font-medium text-brand hover:text-brand-soft">Detalle</Link>
                          <FreshnessLabel freshness={incident.freshness} updatedAt={incident.observedAt ?? ""} sourceName={incident.source.name} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="overflow-hidden rounded-3xl border border-white/[0.07] bg-surface/40">
                <div className="border-b border-white/[0.06] px-5 py-4">
                  <p className="font-display text-base font-semibold text-text-primary">{corridor.cameras.availability.available ? `Cámaras próximas (${corridor.cameras.matches.length})` : "Cámaras: no disponibles"}</p>
                  <p className="mt-1 text-xs text-text-secondary">Catálogo DGT. Estado operativo desconocido.</p>
                </div>
                {!corridor.cameras.availability.available ? (
                  <p className="px-5 py-4 text-sm text-text-secondary">Catálogo de cámaras no disponible{corridor.cameras.availability.error ? `: ${corridor.cameras.availability.error}` : ""}. No se puede concluir si hay elementos próximos.</p>
                ) : corridor.cameras.availability.partial ? (
                  <p className="px-5 py-4 text-sm text-text-secondary">Carga incompleta ({corridor.cameras.matches.length} de {corridor.cameras.availability.total} cargadas): puede haber más elementos próximos.</p>
                ) : corridor.cameras.matches.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-text-secondary">Sin cámaras próximas al trazado.</p>
                ) : (
                  <ul className="divide-y divide-white/[0.06]">
                    {corridor.cameras.matches.slice(0, 20).map(({ item: camera, distanceM, point }) => (
                      <li key={camera.id} className="px-5 py-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <button type="button" onClick={() => { setSelected({ kind: "camera", id: camera.id }); flyTo(point.lng, point.lat); }} className="text-left text-sm font-medium text-text-primary hover:text-brand">
                            {camera.name}
                          </button>
                          <CameraStatusBadge status={camera.status} />
                        </div>
                        <p className="mt-1 text-xs text-text-secondary">{camera.road} · {camera.province || "—"} · a {formatDistance(distanceM)}</p>
                        <div className="mt-2 text-xs">
                          <Link href={`/camaras?camara=${encodeURIComponent(camera.id)}`} className="font-medium text-brand hover:text-brand-soft">Ver cámara</Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="overflow-hidden rounded-3xl border border-white/[0.07] bg-surface/40">
                <div className="border-b border-white/[0.06] px-5 py-4">
                  <p className="font-display text-base font-semibold text-text-primary">{corridor.controls.availability.available ? `Controles próximos (${corridor.controls.matches.length})` : "Controles: no disponibles"}</p>
                  <p className="mt-1 text-xs text-text-secondary">Radares fijos y tramos de velocidad media publicados.</p>
                </div>
                {!corridor.controls.availability.available ? (
                  <p className="px-5 py-4 text-sm text-text-secondary">Catálogo de controles no disponible{corridor.controls.availability.error ? `: ${corridor.controls.availability.error}` : ""}. No se puede concluir si hay elementos próximos.</p>
                ) : corridor.controls.availability.partial ? (
                  <p className="px-5 py-4 text-sm text-text-secondary">Carga incompleta ({corridor.controls.matches.length} de {corridor.controls.availability.total} cargados): puede haber más elementos próximos.</p>
                ) : corridor.controls.matches.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-text-secondary">Sin radares ni tramos de velocidad media próximos al trazado.</p>
                ) : (
                  <ul className="divide-y divide-white/[0.06]">
                    {corridor.controls.matches.slice(0, 20).map(({ item: control, distanceM, point }) => (
                      <li key={control.id} className="px-5 py-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <button type="button" onClick={() => { setSelected({ kind: "control", id: control.id }); flyTo(point.lng, point.lat); }} className="text-left text-sm font-medium text-text-primary hover:text-brand">
                            {control.name}
                          </button>
                          <span className="shrink-0 rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-[10px] text-text-secondary">{formatSpeedControlKind(control.kind)}</span>
                        </div>
                        <p className="mt-1 text-xs text-text-secondary">{control.road} · {control.province || "—"} · a {formatDistance(distanceM)}</p>
                        <div className="mt-2 text-xs">
                          <Link href={`/controles?control=${encodeURIComponent(control.id)}`} className="font-medium text-brand hover:text-brand-soft">Ver ficha</Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {!route && !calculating && (
        <div className="rounded-3xl border border-white/[0.07] bg-surface/40 px-5 py-10">
          <EmptyState
            title="Aún no hay ruta calculada"
            description="Busca y selecciona origen y destino en las listas de localidades y pulsa «Calcular ruta». No se muestra ningún trazado de ejemplo."
          />
        </div>
      )}

      <p className="pb-2 text-center text-xs leading-relaxed text-text-secondary">
        Trazado y estimaciones: proveedor de rutas por carretera. Contexto del trayecto: datos oficiales DGT vía Nomecontroles.
        La proximidad al trazado no implica afección a la circulación.
      </p>
    </div>
  );
}
