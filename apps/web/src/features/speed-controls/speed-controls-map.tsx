"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { SpeedControl } from "@/types/traffic";
import { speedControlColor } from "@/lib/map-data";

type Props = {
  controls: SpeedControl[];
  selectedId?: string;
};

function asPoint(control: SpeedControl): [number, number] | null {
  const g = control.geometry;
  if (!g) return null;
  if (g.type === "Point") {
    const c = g.coordinates as unknown;
    if (Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])) {
      return [Number(c[0]), Number(c[1])];
    }
  }
  if (g.type === "LineString") {
    const coords = (g.coordinates as unknown[]).filter(
      (p): p is [number, number] => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]),
    ) as [number, number][];
    if (coords.length === 0) return null;
    const mid = coords[Math.floor(coords.length / 2)];
    return [mid[0], mid[1]];
  }
  return null;
}

function lineCoords(control: SpeedControl): [number, number][] | null {
  const g = control.geometry;
  if (!g || g.type !== "LineString") return null;
  const coords = (g.coordinates as unknown[]).filter(
    (p): p is [number, number] => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]),
  ) as [number, number][];
  return coords.length >= 2 ? coords : null;
}

export function SpeedControlsMap({ controls, selectedId }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    try {
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: "https://tiles.openfreemap.org/styles/dark",
        center: [-3.7038, 40.4168],
        zoom: 4.5,
        attributionControl: false,
      });
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
      mapRef.current = map;
      map.once("load", () => {
        map.resize();
      });
    } catch {
      mapRef.current = null;
      setMapError("El mapa no está disponible en este navegador o entorno.");
    }
    return () => {
      try { mapRef.current?.remove(); } catch { /* ignore */ }
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const pointFeatures: GeoJSON.Feature[] = [];
    const lineFeatures: GeoJSON.Feature[] = [];
    for (const c of controls) {
      const pt = asPoint(c);
      if (!pt) continue;
      const color = speedControlColor(c.kind);
      const selected = c.id === selectedId;
      pointFeatures.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: pt },
        properties: { id: c.id, kind: c.kind, name: c.name, color, selected: selected ? 1 : 0, radius: selected ? 8 : c.kind === "section" ? 5 : 5, strokeWidth: selected ? 3 : 1.5 },
      });
      const line = lineCoords(c);
      if (line) {
        lineFeatures.push({
          type: "Feature",
          geometry: { type: "LineString", coordinates: line },
          properties: { id: c.id, color, selected: selected ? 1 : 0 },
        });
      }
    }

    const pointData: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: pointFeatures };
    const lineData: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: lineFeatures };

    const apply = () => {
      if (!map.getSource("controls-points")) {
        map.addSource("controls-points", { type: "geojson", data: pointData });
        map.addSource("controls-lines", { type: "geojson", data: lineData });
        map.addLayer({
          id: "controls-lines-casing",
          type: "line",
          source: "controls-lines",
          paint: { "line-color": "#0B0E12", "line-width": ["case", ["==", ["get", "selected"], 1], 7, 4], "line-opacity": 0.8 },
        });
        map.addLayer({
          id: "controls-lines",
          type: "line",
          source: "controls-lines",
          paint: { "line-color": ["get", "color"], "line-width": ["case", ["==", ["get", "selected"], 1], 4, 2.5], "line-opacity": 0.9 },
        });
        map.addLayer({
          id: "controls-points-hit",
          type: "circle",
          source: "controls-points",
          paint: { "circle-radius": 14, "circle-color": "#000", "circle-opacity": 0.01 },
        });
        map.addLayer({
          id: "controls-points",
          type: "circle",
          source: "controls-points",
          paint: {
            "circle-radius": ["get", "radius"],
            "circle-color": ["get", "color"],
            "circle-stroke-width": ["get", "strokeWidth"],
            "circle-stroke-color": "#F3F4F6",
            "circle-opacity": 0.92,
          },
        });
      } else {
        (map.getSource("controls-points") as maplibregl.GeoJSONSource).setData(pointData);
        (map.getSource("controls-lines") as maplibregl.GeoJSONSource).setData(lineData);
      }

      // Fit/center logic
      const selectedFeature = pointFeatures.find((f) => f.properties?.id === selectedId);
      if (selectedFeature && selectedFeature.geometry.type === "Point") {
        const coords = selectedFeature.geometry.coordinates as [number, number];
        map.easeTo({ center: coords, zoom: Math.max(map.getZoom(), 8), duration: 500 });
      } else if (pointFeatures.length > 0) {
        const bounds = new maplibregl.LngLatBounds();
        for (const f of pointFeatures) {
          if (f.geometry.type === "Point") bounds.extend(f.geometry.coordinates as [number, number]);
        }
        if (!bounds.isEmpty()) {
          map.fitBounds(bounds, { padding: 40, maxZoom: 10, duration: 0 });
        }
      }
      map.resize();
    };

    if (map.isStyleLoaded()) apply();
    else map.once("load", apply);
  }, [controls, selectedId]);

  const hasGeo = controls.some((c) => asPoint(c));

  return (
    <div className="relative overflow-hidden rounded-3xl border border-white/[0.07] bg-surface/40">
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
        <div>
          <p className="font-display text-base font-semibold text-text-primary">Mapa de controles</p>
          <p className="mt-1 text-xs text-text-secondary">
            {hasGeo ? "Puntos fijos y tramos con geometría publicada. Selecciona un control para localizarlo." : "Sin geometría disponible para los controles filtrados."}
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-text-secondary">
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#A78BFA]" />Fijo</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#2DD4B6]" />Tramo</span>
        </div>
      </div>
      <div className="relative h-[340px] sm:h-[420px]">
        <div ref={containerRef} className="h-full w-full" />
        {mapError && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0A1017]/90 p-6">
            <div className="max-w-sm text-center">
              <p className="font-display text-base font-semibold text-text-primary">Mapa no disponible</p>
              <p className="mt-2 text-sm leading-relaxed text-text-secondary">{mapError} Puedes consultar el listado y la ficha del control igualmente.</p>
            </div>
          </div>
        )}
        {!mapError && !hasGeo && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="rounded-2xl border border-white/[0.08] bg-[#0F141A]/85 px-4 py-3 text-center text-sm text-text-secondary backdrop-blur-sm">
              No hay coordenadas publicadas para mostrar en el mapa.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
