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
import { formatCameraDirection, formatCategory, formatKilometerText, formatSourceName, formatSpeedLimit, humanizeIncidentDescription } from "@/lib/utils";
import { formatDistance } from "@/lib/geo";
import { getPlaces, getRoute, formatRouteDistance, formatRouteDuration, formatRoutePlaceKind, type RoutePlace, type RoutePath } from "@/lib/routing";
import { buildCorridor, ROUTE_CORRIDOR_M, type CorridorMatch, type CorridorAvailability } from "@/lib/route-geo";
import { RouteMapController } from "@/lib/route-map";
import { getIncidentMarkerPoint } from "@/lib/incident-geo";
import { getCameraMarkerPoint } from "@/lib/camera-geo";
import { getSpeedControlMarkerPoint } from "@/lib/speed-control-geo";
import { loadAllIncidentsForMap } from "@/lib/incidents";
import { cameraPositionDetails, loadAllCameras } from "@/lib/cameras";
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

export function PlaceField({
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
  const [fallback, setFallback] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const autoRetriesRef = useRef(0);
  const lastQueryRef = useRef("");

  useEffect(() => {
    const q = debounced.trim();
    if (lastQueryRef.current !== q) {
      lastQueryRef.current = q;
      autoRetriesRef.current = 0;
    }
    if (q.length < 2) {
      setOptions([]);
      setSearching(false);
      setError(null);
      setFallback(false);
      return;
    }
    const ctrl = new AbortController();
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleAutoRetry = () => {
      if (autoRetriesRef.current >= 2) return;
      autoRetriesRef.current += 1;
      retryTimer = setTimeout(() => setRetryKey((key) => key + 1), autoRetriesRef.current * 2000);
    };
    setSearching(true);
    setError(null);
    getPlaces(q, ctrl.signal)
      .then((res) => {
        setOptions(res.items);
        setSearching(false);
        setFallback(!!res.fallback);
        if (res.error) {
          setError(autoRetriesRef.current >= 2
            ? "La búsqueda de localidades no respondió. Pulsa Reintentar o escribe otra localidad."
            : "La búsqueda de localidades no respondió. Seguimos reintentando automáticamente; también puedes elegir una sugerencia habitual.");
          scheduleAutoRetry();
        }
      })
      .catch(() => {
        if (ctrl.signal.aborted) return;
        setError(autoRetriesRef.current >= 2
          ? "No se pudieron cargar las localidades. Pulsa Reintentar o escribe otra localidad."
          : "No se pudieron cargar las localidades. Seguimos reintentando automáticamente; también puedes elegir una sugerencia habitual.");
        setFallback(false);
        setSearching(false);
        scheduleAutoRetry();
      });
    return () => {
      ctrl.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [debounced, retryKey]);

  const showList = open && !place && (searching || error || options.length > 0 || (debounced.trim().length >= 2 && !searching));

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
          placeholder="Ej. Madrid, Valencia…"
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
              setError(null);
              setFallback(false);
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
      {showList && (
        <div className="mt-1 rounded-lg border border-border bg-surface p-1 shadow-xl" aria-label={`Sugerencias para ${label}`}>
          {searching && <p className="px-3 py-2 text-xs text-text-secondary">Buscando localidades…</p>}
          {error && !searching && (
            <div className="flex items-start justify-between gap-2 px-3 py-2">
              <p className={`text-xs ${fallback ? "text-text-secondary" : "text-warning"}`}>{error}</p>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  autoRetriesRef.current = 0;
                  setRetryKey((k) => k + 1);
                }}
                className="shrink-0 text-xs font-medium text-brand hover:text-brand-soft"
              >
                Reintentar
              </button>
            </div>
          )}
          {!searching && options.length > 0 && (
            <ul className="max-h-56 overflow-y-auto scrollbar-thin" role="listbox" aria-label={`Sugerencias para ${label}`}>
              {options.map((opt) => (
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
                    {opt.detail && <span className="truncate text-xs text-text-secondary">{opt.detail}{opt.source.kind === "fallback" ? " · listado local" : ` · ${formatRoutePlaceKind(opt.kind)}`}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!searching && options.length === 0 && debounced.trim().length >= 2 && (
            <p className="px-3 py-2 text-xs text-text-secondary">Sin localidades para ese texto. Prueba con otra ciudad o escribe el nombre completo.</p>
          )}
        </div>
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
  const [routeEndpoints, setRouteEndpoints] = useState<{ origin: string; destination: string } | null>(null);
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
    setRouteEndpoints({ origin: originPlace.name, destination: destPlace.name });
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
      bits.push(`sin información oficial de ${unavailable.map((k) => names[k]).join(", ")}`);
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

      <Panel>
        <div className="border-b border-border px-4 py-4 sm:px-5">
          {route ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">Trazado calculado</p>
                  <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-text-primary">
                    {routeEndpoints ? `${routeEndpoints.origin} → ${routeEndpoints.destination}` : "Ruta calculada"}
                  </h2>
                </div>
                <div className="flex items-center gap-4 text-sm">
                  <span className="font-display text-2xl font-semibold text-brand">{formatRouteDistance(route.distanceM)}</span>
                  <span className="text-text-secondary">≈ {formatRouteDuration(route.durationS)} en coche</span>
                </div>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-text-secondary">
                Distancia y duración estimadas por el proveedor de rutas para este trazado (no son mediciones oficiales).
                Fuente del trazado: {formatSourceName(route.source.name)}.
              </p>
            </>
          ) : (
            <>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">Mapa del trayecto</p>
              <p className="mt-1 text-sm text-text-secondary">El trazado y los elementos próximos aparecerán aquí al calcular una ruta.</p>
            </>
          )}
        </div>
        <div className="p-4 sm:p-5">
          <div ref={containerRef} className="h-[380px] w-full overflow-hidden rounded-lg border border-border-subtle md:h-[480px]" role="application" aria-label="Mapa del trayecto calculado" />
          {mapError && (
            <div className="mt-3 flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary" role="status">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
              <span>{mapError}</span>
            </div>
          )}
        </div>
      </Panel>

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
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Catálogo de incidencias no disponible. No se puede concluir si hay elementos próximos.</p>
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
                              {humanizeIncidentDescription(incident.title)}
                            </button>
                            <SeverityBadge severity={incident.severity} />
                          </div>
                          <p className="mt-0.5 text-xs text-text-secondary">{incident.road} · {formatKilometerText(incident.province || incident.location || "—")}{incident.direction ? ` · ${formatCameraDirection(incident.direction)}` : ""} · a {formatDistance(distanceM)} del trazado</p>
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
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Catálogo de cámaras no disponible. No se puede concluir si hay elementos próximos.</p>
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
                          <p className="mt-0.5 text-xs text-text-secondary">{camera.road} · {camera.province || "—"}{cameraPositionDetails(camera).length ? ` · ${cameraPositionDetails(camera).join(" · ")}` : ""} · a {formatDistance(distanceM)} del trazado</p>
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
                    description="Radares fijos y tramos de velocidad media publicados por la DGT."
                  />
                  {!corridor.controls.availability.available ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Catálogo de controles no disponible. No se puede concluir si hay elementos próximos.</p>
                  ) : corridor.controls.availability.partial ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Carga incompleta ({corridor.controls.matches.length} de {corridor.controls.availability.total} cargadas): puede haber más elementos próximos.</p>
                  ) : corridor.controls.matches.length === 0 ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Sin radares ni tramos de velocidad media próximos al trazado.</p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {corridor.controls.matches.slice(0, 20).map(({ item: control, distanceM, point }) => (
                        <li key={control.id} className="px-4 py-3 sm:px-5">
                          <div className="flex items-start justify-between gap-2">
                            <button type="button" onClick={() => { setSelected({ kind: "control", id: control.id }); flyTo(point.lng, point.lat); }} className="text-left text-sm font-medium text-text-primary hover:text-brand">
                              {formatKilometerText(control.name)}
                            </button>
                            <span className="shrink-0 rounded-md border border-border bg-surface-raised px-2 py-1 text-[11px] text-text-secondary">{formatSpeedControlKind(control.kind)}</span>
                          </div>
                          <p className="mt-0.5 text-xs text-text-secondary">{control.road} · {control.province || "—"}{control.direction ? ` · ${formatCameraDirection(control.direction)}` : ""} · {formatSpeedLimit(control.speedLimitKmh)} · a {formatDistance(distanceM)} del trazado</p>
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
