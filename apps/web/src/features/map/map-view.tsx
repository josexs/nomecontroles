"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Layers, AlertTriangle, Camera, Radar, MapPin, Info, ChevronRight, LocateFixed } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { DemoDataBanner, SeverityBadge, CameraStatusBadge } from "@/components/ui/status";
import { CameraImage } from "@/components/ui/camera-image";
import { cn, formatCategory, formatStatus, formatCameraDirection, formatKilometerPoint } from "@/lib/utils";
import { cameras, radars } from "@/data/demo";
import type { Incident, Camera as CameraType } from "@/types/traffic";
import type { DataMode, SourceStatus } from "@/lib/api";
import { getIncidentMarkerPoint } from "@/lib/incident-geo";
import { getCameraMarkerPoint } from "@/lib/camera-geo";

type LayerKey = "incidents" | "cameras" | "radars";

type MapViewProps = {
  initialLayer?: string;
  incidents: Incident[];
  total: number;
  isTruncated: boolean;
  mode: DataMode;
  error?: string;
  cameras: CameraType[];
  camerasTotal: number;
  camerasTruncated: boolean;
  camerasMode: DataMode;
  camerasError?: string;
  sourceStatus: SourceStatus[];
};

type RoadContrastOverride = {
  layer: string;
  paint: Record<string, unknown>;
};

/**
 * Slightly raise the presence of major corridors (motorways, trunks) at low
 * zooms on the default style so the network reads through the incident
 * markers. Hues stay neutral grays (no rainbow); labels and hierarchy come
 * from the style itself. Every override is guarded: unknown layers or style
 * updates simply no-op instead of throwing.
 */
const DEFAULT_ROAD_CONTRAST: RoadContrastOverride[] = [
  {
    layer: "highway_motorway_subtle",
    paint: {
      "line-opacity": 1,
      "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1.5, 6, 2, 8, 2.5],
    },
  },
  {
    layer: "highway_major_subtle",
    paint: {
      "line-opacity": 1,
      "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1, 8, 2.5],
    },
  },
];

function enhanceDefaultRoadContrast(map: maplibregl.Map): void {
  for (const { layer, paint } of DEFAULT_ROAD_CONTRAST) {
    try {
      if (!map.getLayer(layer)) continue;
      for (const [prop, value] of Object.entries(paint)) {
        map.setPaintProperty(layer, prop, value);
      }
    } catch {
      // A style update renamed/restyled the layer: skip it, keep the map working.
    }
  }
}

type MarkerItem =
  | { kind: "incident"; id: string; lng: number; lat: number; label: string; sublabel: string; severity: Incident["severity"]; incident: Incident }
  | { kind: "camera"; id: string; lng: number; lat: number; label: string; sublabel: string; status: CameraType["status"]; camera: CameraType }
  | { kind: "radar"; id: string; lng: number; lat: number; label: string; sublabel: string; radar: (typeof radars)[number] };

// Default cartography: OpenFreeMap "dark" style (OpenMapTiles schema, OSM data).
// Free public instance, no registration or API key. Attribution is required
// (OpenStreetMap contributors + OpenMapTiles + OpenFreeMap) and is shown via
// the map attribution control. Override with NEXT_PUBLIC_MAP_STYLE_URL.
const DEFAULT_STYLE = "https://tiles.openfreemap.org/styles/dark";

const cameraMarkers: Array<MarkerItem & { kind: "camera" }> = [
  { kind: "camera", id: "cam-001", lng: -3.88, lat: 40.49, label: "A-6 · Las Rozas", sublabel: "Madrid", status: "available", camera: cameras[0] },
  { kind: "camera", id: "cam-002", lng: -3.66, lat: 40.43, label: "M-30 · Ventas", sublabel: "Madrid", status: "available", camera: cameras[1] },
  { kind: "camera", id: "cam-003", lng: 1.25, lat: 41.11, label: "AP-7 · Tarragona norte", sublabel: "Tarragona", status: "available", camera: cameras[2] },
  { kind: "camera", id: "cam-004", lng: -3.58, lat: 41.14, label: "A-1 · Somosierra", sublabel: "Segovia", status: "unavailable", camera: cameras[3] },
  { kind: "camera", id: "cam-005", lng: -3.73, lat: 40.30, label: "A-42 · Getafe", sublabel: "Madrid", status: "available", camera: cameras[4] },
  { kind: "camera", id: "cam-006", lng: -0.40, lat: 39.49, label: "A-7 · Valencia oeste", sublabel: "Valencia", status: "available", camera: cameras[5] },
];

const radarMarkers: Array<MarkerItem & { kind: "radar" }> = [
  { kind: "radar", id: "rad-001", lng: -3.62, lat: 41.16, label: "Ejemplo: radar A-1", sublabel: "Ubicación de ejemplo", radar: radars[0] },
  { kind: "radar", id: "rad-002", lng: -3.76, lat: 40.36, label: "Ejemplo: tramo M-40", sublabel: "Ubicación de ejemplo", radar: radars[1] },
  { kind: "radar", id: "rad-003", lng: -0.05, lat: 39.95, label: "Ejemplo: radar AP-7", sublabel: "Ubicación de ejemplo", radar: radars[2] },
];

function markerFromIncident(incident: Incident): (MarkerItem & { kind: "incident" }) | null {
  const p = getIncidentMarkerPoint(incident);
  if (!p) return null;
  return {
    kind: "incident",
    id: incident.id,
    lng: p.lng,
    lat: p.lat,
    label: `${incident.road} · ${formatCategory(incident.category)}`,
    sublabel: incident.location || incident.province || "Ubicación no disponible",
    severity: incident.severity,
    incident,
  };
}

function markerColor(item: MarkerItem): string {
  if (item.kind === "incident") {
    if (item.severity === "critical") return "#EF4444";
    if (item.severity === "moderate") return "#FF6B35";
    if (item.severity === "minor") return "#F59E0B";
    if (item.severity === "unknown") return "#9CA3AF";
    return "#38BDF8";
  }
  if (item.kind === "camera") {
    if (item.status === "available") return "#38BDF8";
    if (item.status === "unavailable") return "#9CA3AF";
    return "#9CA3AF";
  }
  return "#A78BFA";
}

function markerBorder(item: MarkerItem): string {
  if (item.kind === "radar") return "#C4B5FD";
  return "rgba(11,14,18,0.8)";
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" });
}

export function MapView({ initialLayer, incidents, total, isTruncated, mode, error, cameras, camerasTotal, camerasTruncated, camerasMode, camerasError, sourceStatus }: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const hasFitRef = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({
    incidents: true,
    cameras: initialLayer !== "radares",
    radars: initialLayer === "radares",
  });
  const [selected, setSelected] = useState<MarkerItem | null>(null);

  const styleUrl = process.env.NEXT_PUBLIC_MAP_STYLE_URL || DEFAULT_STYLE;
  const usingDefaultStyle = !process.env.NEXT_PUBLIC_MAP_STYLE_URL;
  const isDemo = mode === "demo-fallback";
  const primary = sourceStatus.find((s) => s.sourceKey === "dgt_incidents_v37") ?? sourceStatus[0];

  const incidentMarkers = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<MarkerItem & { kind: "incident" }> = [];
    for (const incident of incidents) {
      if (seen.has(incident.id)) continue;
      seen.add(incident.id);
      const m = markerFromIncident(incident);
      if (m) out.push(m);
    }
    return out;
  }, [incidents]);

  useEffect(() => {
    // Select first incident marker by default when available.
    if (!selected && incidentMarkers.length > 0) {
      setSelected(incidentMarkers[0]);
    }
  }, [incidentMarkers, selected]);

  const visibleCameraMarkers: Array<MarkerItem & { kind: "camera" }> = useMemo(() => {
    if (camerasMode !== "demo-fallback") {
      const seen = new Set<string>();
      const out: Array<MarkerItem & { kind: "camera" }> = [];
      for (const camera of cameras) {
        if (seen.has(camera.id)) continue;
        seen.add(camera.id);
        const p = getCameraMarkerPoint(camera);
        if (!p) continue;
        const km = formatKilometerPoint(camera.kilometerPoint);
        out.push({
          kind: "camera",
          id: camera.id,
          lng: p.lng,
          lat: p.lat,
          label: camera.name,
          sublabel: [camera.road, camera.province, km].filter(Boolean).join(" · ") || "Ubicación no disponible",
          status: camera.status,
          camera,
        });
      }
      return out;
    }
    return cameraMarkers;
  }, [cameras, camerasMode]);

  const visibleMarkers = useMemo(() => {
    const items: MarkerItem[] = [];
    if (layers.incidents) items.push(...incidentMarkers);
    if (layers.cameras) items.push(...visibleCameraMarkers);
    if (layers.radars) items.push(...radarMarkers);
    return items;
  }, [layers, incidentMarkers, visibleCameraMarkers]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    try {
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: styleUrl,
        center: [-3.7, 40.2],
        zoom: 5.2,
        attributionControl: false,
      });
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      // The style sources carry no embedded attribution, so it is declared
      // explicitly (required by OpenFreeMap / OpenMapTiles / OSM terms).
      map.addControl(
        new maplibregl.AttributionControl({
          compact: true,
          customAttribution:
            '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> © <a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a>',
        }),
        "bottom-right",
      );
      map.on("load", () => {
        // Boost major-road presence on the bundled default style only; a
        // custom NEXT_PUBLIC_MAP_STYLE_URL keeps its own cartography intact.
        if (usingDefaultStyle) enhanceDefaultRoadContrast(map);
        setMapReady(true);
      });
      map.on("error", () => {
        setMapError("No se ha podido cargar el mapa base por completo. Comprueba la conexión o configura un estilo propio.");
      });
      mapRef.current = map;
    } catch (err) {
      setMapError(err instanceof Error ? err.message : "No se pudo inicializar el mapa.");
    }
    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [styleUrl, usingDefaultStyle]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    visibleMarkers.forEach((item) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "map-marker";
      el.setAttribute("aria-label", item.label);
      el.style.width = "18px";
      el.style.height = "18px";
      el.style.borderRadius = "999px";
      el.style.background = markerColor(item);
      el.style.border = `2px solid ${markerBorder(item)}`;
      el.style.boxShadow = "0 0 0 4px rgba(0,0,0,0.18)";
      el.style.cursor = "pointer";
      el.style.padding = "0";
      el.addEventListener("click", () => {
        setSelected(item);
        map.easeTo({ center: [item.lng, item.lat], zoom: Math.max(map.getZoom(), 7), duration: 450 });
      });
      const marker = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([item.lng, item.lat]).addTo(map);
      markersRef.current.push(marker);
    });
  }, [visibleMarkers, mapReady]);

  // Fit bounds once when real incident markers are available.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || hasFitRef.current) return;
    if (incidentMarkers.length === 0) return;
    hasFitRef.current = true;
    if (incidentMarkers.length === 1) {
      map.easeTo({ center: [incidentMarkers[0].lng, incidentMarkers[0].lat], zoom: 7, duration: 400 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const m of incidentMarkers) bounds.extend([m.lng, m.lat]);
    map.fitBounds(bounds, { padding: 50, maxZoom: 8, duration: 400 });
  }, [incidentMarkers, mapReady]);

  const toggleLayer = (key: LayerKey) => setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  const selectedIncident = selected?.kind === "incident" ? selected.incident : null;
  const selectedCamera = selected?.kind === "camera" ? selected.camera : null;
  const selectedRadar = selected?.kind === "radar" ? selected.radar : null;

  return (
    <div className="mx-auto max-w-[1800px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">Mapa de red</p>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">Mapa interactivo</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
            Incidencias y cámaras desde backend (DGT normalizada) cuando está disponible. Los radares siguen en modo demo.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-text-secondary">
          <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isDemo ? "Fallback demo" : "Fuente DGT (dev)"}{primary?.lastSuccessAt ? ` · Actualizada ${formatDate(primary.lastSuccessAt)}` : ""}</span>
        </div>
      </div>

      {isDemo ? (
        <DemoDataBanner message="Backend no disponible: las incidencias del mapa son de demostración. Cámaras y radares también son demo." />
      ) : (
        <div className="flex items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-information" aria-hidden="true" />
          <span>
            Incidencias cargadas desde backend ({incidents.length} de {total} registros, {incidentMarkers.length} con geometría).
            {incidents.length > incidentMarkers.length && ` ${incidents.length - incidentMarkers.length} sin geometría aparecen solo en listado.`}
            {" "}Cámaras: {camerasMode === "demo-fallback" ? "demo" : `backend (${visibleCameraMarkers.length} de ${camerasTotal} en catálogo)`}. Radares: demo.
            {isTruncated && <span className="text-warning"> El mapa muestra una carga parcial por el límite de seguridad; quedan {Math.max(0, total - incidents.length)} incidencias fuera del mapa.</span>}
            {camerasTruncated && <span className="text-warning"> Carga parcial de cámaras por el límite de seguridad.</span>}
          </span>
        </div>
      )}
      {error && !isDemo && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>Aviso de fuente: {error}</span>
        </div>
      )}
      {camerasError && camerasMode !== "demo-fallback" && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>Aviso de fuente (cámaras): {camerasError}</span>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-4">
          <Panel>
            <div className="border-b border-border px-4 py-4 sm:px-5">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-brand" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-text-primary">Capas</h2>
              </div>
              <p className="mt-1 text-sm text-text-secondary">Activa o desactiva categorías en el mapa.</p>
            </div>
            <div className="space-y-2 p-4 sm:p-5">
              {[
                { key: "incidents" as const, label: "Incidencias", count: incidentMarkers.length, icon: AlertTriangle, color: "text-brand", note: isDemo ? "demo" : "backend" },
                { key: "cameras" as const, label: "Cámaras", count: visibleCameraMarkers.length, icon: Camera, color: "text-information", note: camerasMode === "demo-fallback" ? "demo" : "backend" },
                { key: "radars" as const, label: "Radares (ejemplo)", count: radarMarkers.length, icon: Radar, color: "text-[#A78BFA]", note: "demo" },
              ].map((layer) => {
                const Icon = layer.icon;
                const active = layers[layer.key];
                return (
                  <button key={layer.key} type="button" onClick={() => toggleLayer(layer.key)} aria-pressed={active}
                    className={cn("flex w-full items-center justify-between rounded-lg border px-3 py-3 text-left transition-colors", active ? "border-border bg-surface-raised/50" : "border-border-subtle bg-transparent opacity-70 hover:opacity-100")}>
                    <span className="flex items-center gap-3">
                      <Icon className={cn("h-4 w-4", layer.color)} aria-hidden="true" />
                      <span>
                        <span className="block text-sm font-medium text-text-primary">{layer.label}</span>
                        <span className="block text-xs text-text-secondary">{layer.count} marcadores ({layer.note})</span>
                      </span>
                    </span>
                    <span className={cn("relative h-5 w-9 rounded-full border transition-colors", active ? "border-brand/40 bg-brand/30" : "border-border bg-background")} aria-hidden="true">
                      <span className={cn("absolute top-0.5 h-3.5 w-3.5 rounded-full transition-transform", active ? "left-[18px] bg-brand" : "left-0.5 bg-text-secondary")} />
                    </span>
                  </button>
                );
              })}
            </div>
          </Panel>

          <Panel className="min-h-[220px]">
            <div className="border-b border-border px-4 py-4 sm:px-5">
              <h2 className="font-display text-base font-semibold text-text-primary">Elemento seleccionado</h2>
              <p className="mt-1 text-sm text-text-secondary">Haz clic en un marcador para ver el detalle.</p>
            </div>
            <div className="p-4 sm:p-5">
              {!selected && <p className="text-sm text-text-secondary">No hay ningún elemento seleccionado.</p>}
              {selected && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: markerColor(selected) }} aria-hidden="true" />
                    <p className="text-sm font-medium text-text-primary">{selected.label}</p>
                  </div>
                  <p className="text-sm text-text-secondary">{selected.sublabel}</p>

                  {selectedIncident && (
                    <div className="space-y-2 rounded-lg border border-border-subtle bg-background/40 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-text-secondary">{formatCategory(selectedIncident.category)} · {formatStatus(selectedIncident.status)}</span>
                        <SeverityBadge severity={selectedIncident.severity} />
                      </div>
                      <p className="text-sm text-text-primary">{selectedIncident.title}</p>
                      <p className="text-xs leading-relaxed text-text-secondary">{selectedIncident.description || "Sin descripción adicional."}</p>
                      <p className="text-[11px] text-text-secondary">Actualización: {formatDate(selectedIncident.updatedAt)} · {isDemo ? "Demo" : "DGT"}</p>
                      <Link href={`/incidencias/${encodeURIComponent(selectedIncident.id)}`} className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:text-brand-soft">
                        Ver detalle <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </div>
                  )}

                  {selectedCamera && (
                    <div className="space-y-2 rounded-lg border border-border-subtle bg-background/40 p-3">
                      <CameraImage
                        src={selectedCamera.imageUrl}
                        alt={`Vista de la cámara ${selectedCamera.name}`}
                        live={camerasMode !== "demo-fallback"}
                        className="aspect-video w-full rounded-md"
                      />
                      <CameraStatusBadge status={selectedCamera.status} />
                      <p className="text-xs text-text-secondary">{formatCameraDirection(selectedCamera.direction)}</p>
                      <p className="text-[11px] text-text-secondary">Actualización: {formatDate(selectedCamera.updatedAt)} · {camerasMode === "demo-fallback" ? "Demo" : "DGT"}</p>
                      <Link href={`/camaras?camara=${encodeURIComponent(selectedCamera.id)}`} className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:text-brand-soft">
                        Ver ficha de cámara <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </div>
                  )}

                  {selectedRadar && (
                    <div className="space-y-2 rounded-lg border border-border-subtle bg-background/40 p-3">
                      <p className="text-xs text-text-secondary">{selectedRadar.location}</p>
                      <p className="text-[11px] text-warning">Ejemplo de interfaz. No es una ubicación real verificada.</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </Panel>
        </div>

        <div className="xl:col-span-8">
          <Panel className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
              <div className="flex items-center gap-2 text-sm text-text-secondary">
                <MapPin className="h-4 w-4" aria-hidden="true" />
                <span>España · {visibleMarkers.length} marcadores visibles · {incidents.length}/{total} incidencias cargadas</span>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-text-secondary"><span className="h-2 w-2 rounded-full bg-critical" />Crítica</span>
                <span className="inline-flex items-center gap-1.5 text-text-secondary"><span className="h-2 w-2 rounded-full bg-brand" />Moderada</span>
                <span className="inline-flex items-center gap-1.5 text-text-secondary"><span className="h-2 w-2 rounded-full bg-information" />Cámara</span>
              </div>
            </div>
            <div className="relative">
              <div ref={containerRef} className="h-[420px] w-full bg-[#0D1218] sm:h-[560px] lg:h-[720px]" aria-label="Mapa interactivo de tráfico" role="application" />
              {mapError && (
                <div className="absolute left-3 top-3 max-w-md rounded-lg border border-warning/25 bg-[#0F141A]/95 px-3 py-2.5 text-xs leading-relaxed text-text-secondary shadow-sm">
                  <div className="flex items-start gap-2">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                    <span>{mapError}</span>
                  </div>
                </div>
              )}
              {!mapReady && !mapError && (
                <div className="absolute inset-0 flex items-center justify-center bg-[#0D1218]/60">
                  <div className="rounded-lg border border-border bg-surface/95 px-4 py-3 text-sm text-text-secondary">Cargando mapa...</div>
                </div>
              )}
            </div>
            <div className="border-t border-border px-4 py-3 text-[11px] leading-relaxed text-text-secondary sm:px-5">
              {usingDefaultStyle ? (
                <span>Mapa base: estilo oscuro <span className="text-text-primary">OpenFreeMap</span> (datos OpenStreetMap, sin clave; atribución visible en el mapa). Para usar otro proveedor (p. ej. CARTO con clave o autoalojado), configurar <code className="rounded bg-surface-raised px-1 py-0.5 text-text-primary">NEXT_PUBLIC_MAP_STYLE_URL</code>.</span>
              ) : (
                <span>Mapa base configurado por entorno mediante <code className="rounded bg-surface-raised px-1 py-0.5 text-text-primary">NEXT_PUBLIC_MAP_STYLE_URL</code>.</span>
              )}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
