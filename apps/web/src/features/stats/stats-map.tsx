"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

export type StatsMapPoint = {
  id: string;
  kind: "cameras" | "radar_fixed" | "radar_section" | "incidents";
  lng: number;
  lat: number;
  label: string;
  province?: string | null;
  road?: string | null;
};

type LayerKey = "incidents" | "cameras" | "radar_fixed" | "radar_section";

const STYLE = process.env.NEXT_PUBLIC_MAP_STYLE_URL || "https://tiles.openfreemap.org/styles/dark";

const LAYERS: { key: LayerKey; label: string; color: string; off: string }[] = [
  { key: "incidents", label: "Incidencias", color: "#F59E0B", off: "rgba(245,158,11,0.25)" },
  { key: "cameras", label: "Cámaras", color: "#FF6B35", off: "rgba(255,107,53,0.25)" },
  { key: "radar_fixed", label: "Radares fijos", color: "#60A5FA", off: "rgba(96,165,250,0.25)" },
  { key: "radar_section", label: "Tramos velocidad media", color: "#34D399", off: "rgba(52,211,153,0.25)" },
];

function toFeatureCollection(points: StatsMapPoint[], kind: LayerKey) {
  return {
    type: "FeatureCollection" as const,
    features: points.filter((p) => p.kind === kind).map((p) => ({
      type: "Feature" as const,
      properties: { id: p.id, label: p.label, province: p.province ?? "", road: p.road ?? "", kind: p.kind },
      geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] },
    })),
  };
}

export function StatsMap({ points }: { points: StatsMapPoint[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [enabled, setEnabled] = useState<Record<LayerKey, boolean>>({
    incidents: true,
    cameras: true,
    radar_fixed: true,
    radar_section: true,
  });

  const counts = useMemo(() => {
    const c: Record<LayerKey, number> = { incidents: 0, cameras: 0, radar_fixed: 0, radar_section: 0 };
    for (const p of points) c[p.kind]++;
    return c;
  }, [points]);

  const collections = useMemo(() => ({
    incidents: toFeatureCollection(points, "incidents"),
    cameras: toFeatureCollection(points, "cameras"),
    radar_fixed: toFeatureCollection(points, "radar_fixed"),
    radar_section: toFeatureCollection(points, "radar_section"),
  }), [points]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE,
      center: [-3.7, 40.2],
      zoom: 4.6,
      attributionControl: false,
      cooperativeGestures: true,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors © <a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a>' }), "bottom-right");

    map.on("load", () => {
      (Object.keys(collections) as LayerKey[]).forEach((key) => {
        map.addSource(`stats-${key}`, { type: "geojson", data: collections[key], cluster: key !== "radar_section", clusterRadius: 36, clusterMaxZoom: 12 });
        const color = LAYERS.find((l) => l.key === key)!.color;
        if (key !== "radar_section") {
          map.addLayer({
            id: `stats-${key}-clusters`,
            type: "circle",
            source: `stats-${key}`,
            filter: ["has", "point_count"],
            paint: {
              "circle-color": color,
              "circle-opacity": 0.22,
              "circle-stroke-color": color,
              "circle-stroke-width": 1,
              "circle-radius": ["step", ["get", "point_count"], 12, 20, 16, 80, 22, 250, 28],
            },
          });
          map.addLayer({
            id: `stats-${key}-cluster-count`,
            type: "symbol",
            source: `stats-${key}`,
            filter: ["has", "point_count"],
            layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 11 },
            paint: { "text-color": "#E5E7EB" },
          });
        }
        map.addLayer({
          id: `stats-${key}-points`,
          type: "circle",
          source: `stats-${key}`,
          filter: key === "radar_section" ? undefined : ["!", ["has", "point_count"]],
          paint: {
            "circle-color": color,
            "circle-radius": key === "incidents" ? 3.5 : 4,
            "circle-opacity": 0.82,
            "circle-stroke-color": "rgba(11,14,18,0.8)",
            "circle-stroke-width": 1,
          },
        });
      });

      // fit to data
      const bounds = new maplibregl.LngLatBounds();
      let has = false;
      for (const p of points) { if (Number.isFinite(p.lng) && Number.isFinite(p.lat)) { bounds.extend([p.lng, p.lat]); has = true; } }
      if (has) map.fitBounds(bounds, { padding: 28, maxZoom: 6.2, duration: 0 });

      setReady(true);
    });

    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: "stats-map-popup" });
    const show = (e: maplibregl.MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = "pointer";
      const f = e.features?.[0];
      if (!f || f.geometry.type !== "Point") return;
      const coords = (f.geometry.coordinates as number[]).slice() as [number, number];
      const props = (f.properties ?? {}) as { label?: string; road?: string; province?: string };
      const name = props.label || "Elemento";
      const meta = [props.road, props.province].filter(Boolean).join(" · ");
      popup.setLngLat(coords).setHTML(`<div style="font:12px/1.4 Inter,system-ui,sans-serif;color:#1F2937"><strong style="color:#111827">${escapeHtml(name)}</strong>${meta ? `<div style="color:#6B7280;margin-top:2px">${escapeHtml(meta)}</div>` : ""}</div>`).addTo(map);
    };
    const hide = () => { map.getCanvas().style.cursor = ""; popup.remove(); };

    LAYERS.forEach((l) => {
      map.on("mouseenter", `stats-${l.key}-points`, show);
      map.on("mouseleave", `stats-${l.key}-points`, hide);
    });

    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // sync data
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (Object.keys(collections) as LayerKey[]).forEach((key) => {
      const src = map.getSource(`stats-${key}`) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(collections[key] as unknown as GeoJSON.FeatureCollection);
    });
  }, [collections, ready]);

  // sync visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (Object.keys(enabled) as LayerKey[]).forEach((key) => {
      const vis = enabled[key] ? "visible" : "none";
      [`stats-${key}-points`, `stats-${key}-clusters`, `stats-${key}-cluster-count`].forEach((id) => {
        if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
      });
    });
  }, [enabled, ready]);

  const totalVisible = (Object.keys(enabled) as LayerKey[]).reduce((s, k) => s + (enabled[k] ? counts[k] : 0), 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {LAYERS.map((l) => {
          const on = enabled[l.key];
          return (
            <button
              key={l.key}
              type="button"
              onClick={() => setEnabled((prev) => ({ ...prev, [l.key]: !prev[l.key] }))}
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${on ? "border-white/10 bg-white/[0.06] text-text-primary" : "border-border-subtle bg-transparent text-text-secondary"}`}
              aria-pressed={on}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: on ? l.color : l.off }} aria-hidden="true" />
              <span>{l.label}</span>
              <span className="tabular-nums text-text-secondary">{counts[l.key]}</span>
            </button>
          );
        })}
        <span className="ml-auto self-center text-xs text-text-secondary">Mostrando <span className="tabular-nums text-text-primary">{totalVisible}</span> elementos</span>
      </div>
      <div className="relative overflow-hidden rounded-xl border border-border bg-[#0B0E12]">
        <div ref={containerRef} className="h-[420px] w-full sm:h-[520px]" />
        {!ready && <div className="absolute inset-0 flex items-center justify-center text-sm text-text-secondary">Cargando mapa…</div>}
      </div>
      <p className="text-[11px] leading-relaxed text-text-secondary">
        Mapa basado en coordenadas reales publicadas por DGT. Los puntos se agrupan al alejar para mantener rendimiento; acerca para ver detalle. Los tramos de velocidad media se representan por su punto de inicio publicado.
      </p>
    </div>
  );
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c));
}
