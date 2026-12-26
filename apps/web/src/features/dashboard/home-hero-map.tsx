"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { ArrowUpRight, Layers, Maximize2 } from "lucide-react";
import type { Incident, Camera, SpeedControl } from "@/types/traffic";
import { buildCameraCollection, buildIncidentCollection, buildSpeedControlCollection } from "@/lib/map-data";

const DEFAULT_STYLE = "https://tiles.openfreemap.org/styles/dark";
const INCIDENTS_SOURCE = "hero-incidents";
const CAMERAS_SOURCE = "hero-cameras";
const RADARS_SOURCE = "hero-radars";

type Props = {
  incidents: Incident[];
  cameras: Camera[];
  controls: SpeedControl[];
};

export function HomeHeroMap({ incidents, cameras, controls }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const styleUrl = process.env.NEXT_PUBLIC_MAP_STYLE_URL || DEFAULT_STYLE;
  const inc = useMemo(() => buildIncidentCollection(incidents.slice(0, 500)), [incidents]);
  const cams = useMemo(() => buildCameraCollection(cameras.slice(0, 500)), [cameras]);
  const rads = useMemo(() => buildSpeedControlCollection(controls.slice(0, 600)), [controls]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    try {
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: styleUrl,
        center: [-3.5, 40.0],
        zoom: 4.8,
        attributionControl: false,
        interactive: true,
      });
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
      map.addControl(
        new maplibregl.AttributionControl({
          compact: true,
          customAttribution:
            '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OSM</a> © <a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a>',
        }),
        "bottom-right",
      );
      map.on("load", () => {
        try { (window as unknown as {__homeMap?: unknown}).__homeMap = map; } catch {}
        map.resize();
        const empty = { type: "FeatureCollection", features: [] } as unknown as GeoJSON.FeatureCollection;
        map.addSource(INCIDENTS_SOURCE, { type: "geojson", data: empty, cluster: true, clusterRadius: 44, clusterMaxZoom: 12 });
        map.addSource(CAMERAS_SOURCE, { type: "geojson", data: empty, cluster: true, clusterRadius: 55, clusterMaxZoom: 12 });
        map.addSource(RADARS_SOURCE, { type: "geojson", data: empty, cluster: true, clusterRadius: 48, clusterMaxZoom: 12 });

        map.addLayer({ id: "h-inc-c", type: "circle", source: INCIDENTS_SOURCE, filter: ["has", "point_count"],
          paint: { "circle-color": "#241417", "circle-stroke-color": "#FF6B35", "circle-stroke-width": 1.5, "circle-radius": ["step", ["get", "point_count"], 14, 50, 18, 200, 24] } });
        map.addLayer({ id: "h-inc-ct", type: "symbol", source: INCIDENTS_SOURCE, filter: ["has", "point_count"],
          layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 10, "text-font": ["Noto Sans Regular"] }, paint: { "text-color": "#F3F6F9" } });
        map.addLayer({ id: "h-inc-p", type: "circle", source: INCIDENTS_SOURCE, filter: ["!", ["has", "point_count"]],
          paint: { "circle-color": ["get", "color"], "circle-opacity": ["get", "opacity"], "circle-radius": 5, "circle-stroke-color": "#070B10", "circle-stroke-width": 1.5 } });

        map.addLayer({ id: "h-cam-c", type: "circle", source: CAMERAS_SOURCE, filter: ["has", "point_count"],
          paint: { "circle-color": "#0F1E2A", "circle-stroke-color": "#4CC9FF", "circle-stroke-width": 1.5, "circle-radius": ["step", ["get", "point_count"], 13, 100, 17, 400, 22] } });
        map.addLayer({ id: "h-cam-ct", type: "symbol", source: CAMERAS_SOURCE, filter: ["has", "point_count"],
          layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 10, "text-font": ["Noto Sans Regular"] }, paint: { "text-color": "#F3F6F9" } });
        map.addLayer({ id: "h-cam-p", type: "circle", source: CAMERAS_SOURCE, filter: ["!", ["has", "point_count"]],
          paint: { "circle-color": "#4CC9FF", "circle-radius": 4, "circle-stroke-color": "#070B10", "circle-stroke-width": 1.5, "circle-opacity": 0.85 } });

        map.addLayer({ id: "h-rad-c", type: "circle", source: RADARS_SOURCE, filter: ["has", "point_count"],
          paint: { "circle-color": "#1A1426", "circle-stroke-color": "#A78BFA", "circle-stroke-width": 1.5, "circle-radius": ["step", ["get", "point_count"], 13, 100, 17, 400, 22] } });
        map.addLayer({ id: "h-rad-ct", type: "symbol", source: RADARS_SOURCE, filter: ["has", "point_count"],
          layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 10, "text-font": ["Noto Sans Regular"] }, paint: { "text-color": "#F3F6F9" } });
        map.addLayer({ id: "h-rad-p", type: "circle", source: RADARS_SOURCE, filter: ["!", ["has", "point_count"]],
          paint: { "circle-color": ["get", "color"], "circle-radius": 4, "circle-stroke-color": "#070B10", "circle-stroke-width": 1.5, "circle-opacity": 0.85 } });

        readyRef.current = true;
        setReady(true);
      });
      map.on("error", (e) => {
        try {
          const w = window as unknown as {__homeMapErrors?: string[]};
          w.__homeMapErrors = w.__homeMapErrors || [];
          const err = e as {error?: {message?: string}; message?: string} | undefined;
          w.__homeMapErrors.push(String(err?.error?.message || err?.message || 'map-error'));
        } catch {}
      });
      map.on("idle", () => { try { (window as unknown as {__homeMapIdle?: boolean}).__homeMapIdle = true; } catch {} });
      mapRef.current = map;
      try { (containerRef.current as unknown as {__map?: unknown}).__map = map; (window as unknown as {__homeMap?: unknown}).__homeMap = map; } catch {}
      // Ensure tiles are requested even if layout settles after mount.
      const doResize = () => {
        try {
          map.resize();
          map.triggerRepaint();
        } catch {}
      };
      requestAnimationFrame(doResize);
      setTimeout(doResize, 100);
      setTimeout(doResize, 500);
      setTimeout(doResize, 1500);
      setTimeout(() => { try { map.resize(); map.jumpTo({ center: [-3.5, 40.0], zoom: 4.8 }); } catch {} }, 800);
    } catch {
      setFailed(true);
    }
    return () => { mapRef.current?.remove(); mapRef.current = null; readyRef.current = false; };
  }, [styleUrl]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !readyRef.current) return;
    try {
      (map.getSource(INCIDENTS_SOURCE) as maplibregl.GeoJSONSource)?.setData(inc as unknown as GeoJSON.FeatureCollection);
      (map.getSource(CAMERAS_SOURCE) as maplibregl.GeoJSONSource)?.setData(cams as unknown as GeoJSON.FeatureCollection);
      (map.getSource(RADARS_SOURCE) as maplibregl.GeoJSONSource)?.setData(rads as unknown as GeoJSON.FeatureCollection);
    } catch { /* noop */ }
  }, [inc, cams, rads, ready]);

  return (
    <div className="relative h-full min-h-[420px] w-full overflow-hidden rounded-[28px] border border-white/[0.08] bg-[#0a1017] shadow-[0_30px_120px_rgba(0,0,0,0.5)]">
      <div className="absolute inset-0">
        <div ref={containerRef} className="h-full w-full" aria-label="Mapa de tráfico de España" role="img" />
      </div>
      {/* atmospheric overlays */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_50%_at_50%_30%,rgba(255,107,53,0.10),transparent_70%)]" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#070b10] via-transparent to-[#070b10]/30" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#070b10]/50 via-transparent to-transparent" />

      {/* top-left label */}
      <div className="absolute left-4 top-4 z-10 flex items-center gap-2">
        <div className="glass flex items-center gap-2 rounded-full border border-white/[0.08] px-3 py-1.5 text-[11px] text-text-secondary">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand/70 motion-reduce:hidden" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-brand" />
          </span>
          <span className="font-medium text-text-primary/90">Mapa en vivo</span>
          <span className="text-white/20">·</span>
          <span>Red nacional</span>
        </div>
      </div>

      {/* legend */}
      <div className="absolute bottom-4 left-4 z-10 glass rounded-2xl border border-white/[0.08] p-3">
        <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-text-secondary">
          <Layers className="h-3 w-3" aria-hidden /> Capas
        </p>
        <div className="space-y-1.5 text-[11px] text-text-secondary">
          <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-brand" />Incidencias</div>
          <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-information" />Cámaras</div>
          <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-[#A78BFA]" />Radares / tramos</div>
        </div>
      </div>

      {/* CTA */}
      <div className="absolute bottom-4 right-14 z-10 sm:right-16">
        <Link href="/mapa" className="glass inline-flex items-center gap-2 rounded-full border border-white/[0.10] px-4 py-2 text-xs font-medium text-text-primary transition-colors hover:bg-white/[0.08]">
          <Maximize2 className="h-3.5 w-3.5 text-brand" aria-hidden />
          Abrir mapa completo
          <ArrowUpRight className="h-3.5 w-3.5 text-text-secondary" aria-hidden />
        </Link>
      </div>

      {failed && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#0a1017]/80 p-6 text-center">
          <div>
            <p className="text-sm font-medium text-text-primary">Mapa no disponible</p>
            <p className="mt-1 text-xs text-text-secondary">No se pudo cargar el mapa base. Los datos siguen disponibles en el listado.</p>
            <Link href="/mapa" className="mt-3 inline-flex text-xs font-medium text-brand hover:text-brand-soft">Ir al mapa →</Link>
          </div>
        </div>
      )}
    </div>
  );
}
