"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Layers, AlertTriangle, Camera, Radar, MapPin, Info, ChevronRight, LocateFixed, RefreshCw, Filter, X, Star } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { SeverityBadge, CameraStatusBadge, FreshnessLabel, LifecycleBadge } from "@/components/ui/status";
import { CameraImage } from "@/components/ui/camera-image";
import { cn, formatCategory, formatKilometerText, formatSpeedLimit, formatStatus, formatCameraDirection, formatKilometerPoint, humanizeIncidentDescription } from "@/lib/utils";
import type { Incident } from "@/types/traffic";
import { describeSourceFreshness, overallFreshness } from "@/lib/freshness";
import { useLiveMapData, type LiveMapSnapshot } from "@/lib/use-live-map-data";
import {
  buildCameraCollection,
  buildIncidentCollection,
  buildSpeedControlPointCollection,
  buildSpeedControlLineCollection,
  activeViewportCounts,
  cameraFilterOptions,
  countFeaturesInViewport,
  filterCameras,
  filterIncidents,
  filterSpeedControls,
  incidentFilterOptions,
  resolveSelection,
  speedControlColor,
  speedControlFilterOptions,
  type CameraMapFilter,
  type IncidentMapFilter,
  type MapViewportBounds,
  type SpeedControlMapFilter,
} from "@/lib/map-data";
import { useCameraFavorites } from "@/lib/use-camera-favorites";
import {
  accuracyRing,
  formatDistance,
  nearbyCameras,
  nearbyIncidents,
  nearbySpeedControls,
  RADIUS_OPTIONS,
  zoneCenterFromCameras,
  type GeoPoint,
} from "@/lib/geo";
import { formatSpeedControlKind } from "@/lib/speed-controls";
import { useGeolocation, GPS_PRIVACY_NOTE, tileProviderNote } from "@/lib/geolocation";
import { formatDateTime } from "@/lib/date";

type LayerKey = "incidents" | "cameras" | "radars";

type MapViewProps = {
  initialLayer?: string;
  /** Record id to center + select on load (from /buscar "Ver en mapa"). */
  focusId?: string;
} & LiveMapSnapshot;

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

// Default cartography: OpenFreeMap "dark" style (OpenMapTiles schema, OSM data).
// Free public instance, no registration or API key. Attribution is required
// (OpenStreetMap contributors + OpenMapTiles + OpenFreeMap) and is shown via
// the map attribution control. Override with NEXT_PUBLIC_MAP_STYLE_URL.
const DEFAULT_STYLE = "https://tiles.openfreemap.org/styles/dark";

const INCIDENTS_SOURCE = "incidents-src";
const CAMERAS_SOURCE = "cameras-src";
const SPEED_CONTROLS_SOURCE = "speed-controls-src";
const SPEED_CONTROLS_LINES_SOURCE = "speed-controls-lines-src";
const SELECTED_SOURCE = "selected-src";
const USER_SOURCE = "user-src";

function laneLabel(laneInfo: string | null | undefined): string | null {
  if (!laneInfo) return null;
  const known: Record<string, string> = {
    leftLane: "Carril izquierdo",
    rightLane: "Carril derecho",
    centreLane: "Carril central",
    middleLanes: "Carriles centrales",
    allLanes: "Todos los carriles",
    hardShoulder: "Arcén",
  };
  return known[laneInfo] ?? laneInfo;
}

function formatDate(value: string | null | undefined): string {
  return formatDateTime(value);
}

function markerColorForIncident(severity: Incident["severity"]): string {
  if (severity === "critical") return "#EF4444";
  if (severity === "moderate") return "#FF6B35";
  if (severity === "minor") return "#F59E0B";
  if (severity === "unknown") return "#9CA3AF";
  return "#38BDF8";
}

export function MapView(initial: MapViewProps) {
  const { initialLayer, focusId, ...snapshot } = initial;
  const live = useLiveMapData(snapshot);
  const {
    incidents, total, isTruncated, mode, error,
    cameras, camerasTotal, camerasTruncated, camerasMode, camerasError,
    speedControls, speedControlsTotal, speedControlsMode, speedControlsError,
    sourceStatus, lastUpdated, refreshing, refreshNow,
    statusError,
  } = live;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const layersReadyRef = useRef(false);
  const hasFitRef = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [viewportBounds, setViewportBounds] = useState<MapViewportBounds | null>(null);
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({
    incidents: true,
    cameras: initialLayer !== "radares",
    radars: initialLayer === "radares",
  });
  const [incidentFilter, setIncidentFilter] = useState<IncidentMapFilter>({});
  const [cameraFilter, setCameraFilter] = useState<CameraMapFilter>({});
  const [speedControlFilter, setSpeedControlFilter] = useState<SpeedControlMapFilter>({});
  const [selected, setSelected] = useState<{ kind: "incident" | "camera" | "radar"; id: string } | null>(null);
  const { isFavorite: isFavoriteCamera, toggleFavorite: toggleFavoriteCamera } = useCameraFavorites();

  const styleUrl = process.env.NEXT_PUBLIC_MAP_STYLE_URL || DEFAULT_STYLE;
  const usingDefaultStyle = !process.env.NEXT_PUBLIC_MAP_STYLE_URL;
  const isDemo = mode === "demo-fallback";
  const primary = sourceStatus.find((s) => s.sourceKey === "dgt_incidents_v37") ?? sourceStatus[0];
  const camerasSource = sourceStatus.find((s) => s.sourceKey === "dgt_cameras_v37");
  const radarsSource = sourceStatus.find((s) => s.sourceKey === "dgt_radars_v1");
  const incidentsFreshness = describeSourceFreshness(primary?.freshness);
  const camerasFreshness = describeSourceFreshness(camerasSource?.freshness);
  const radarsFreshness = describeSourceFreshness(radarsSource?.freshness);
  const mapOverall = overallFreshness([primary, camerasSource, radarsSource]);
  const staleMapSources: string[] = [];
  if (incidentsFreshness.isStale) staleMapSources.push("incidencias");
  if (camerasFreshness.isStale) staleMapSources.push("cámaras");
  if (radarsFreshness.isStale) staleMapSources.push("controles");
  /** Live records exist but a paged load failed: counts/lists are incomplete. */
  const speedControlsPartial =
    speedControlsMode !== "demo-fallback" && !!speedControlsError && speedControls.length > 0;

  const incidentOptions = useMemo(() => incidentFilterOptions(incidents), [incidents]);
  const cameraOptions = useMemo(() => cameraFilterOptions(cameras), [cameras]);
  const speedControlOptions = useMemo(() => speedControlFilterOptions(speedControls), [speedControls]);

  const filteredIncidents = useMemo(() => filterIncidents(incidents, incidentFilter), [incidents, incidentFilter]);
  const filteredCameras = useMemo(() => filterCameras(cameras, cameraFilter), [cameras, cameraFilter]);
  const filteredSpeedControls = useMemo(
    () => filterSpeedControls(speedControls, speedControlFilter),
    [speedControls, speedControlFilter],
  );
  // Nearby ("cerca de mí"): GPS on demand or manual zone, never combined
  // with anything else. Coordinates stay in browser memory only.
  const geo = useGeolocation();
  const [nearbyMode, setNearbyMode] = useState<"gps" | "zone" | null>(null);
  const [nearbyRadiusM, setNearbyRadiusM] = useState(5000);
  const [nearbyOn, setNearbyOn] = useState(true);
  const [zoneProvince, setZoneProvince] = useState("");

  const zoneCenter = useMemo(
    () => (zoneProvince ? zoneCenterFromCameras(cameras, zoneProvince) : null),
    [cameras, zoneProvince],
  );
  const activeCenter: GeoPoint | null = useMemo(
    () =>
      nearbyMode === "gps"
        ? geo.position ? { lat: geo.position.lat, lng: geo.position.lng } : null
        : nearbyMode === "zone" ? zoneCenter : null,
    [nearbyMode, geo.position, zoneCenter],
  );
  const proximityOn = nearbyOn && activeCenter !== null;

  const nearIncidents = useMemo(
    () => (proximityOn && activeCenter ? nearbyIncidents(filteredIncidents, activeCenter, nearbyRadiusM) : []),
    [filteredIncidents, activeCenter, nearbyRadiusM, proximityOn],
  );
  const nearCameras = useMemo(
    () => (proximityOn && activeCenter ? nearbyCameras(filteredCameras, activeCenter, nearbyRadiusM) : []),
    [filteredCameras, activeCenter, nearbyRadiusM, proximityOn],
  );
  const nearSpeedControls = useMemo(
    () => (proximityOn && activeCenter ? nearbySpeedControls(filteredSpeedControls, activeCenter, nearbyRadiusM) : []),
    [filteredSpeedControls, activeCenter, nearbyRadiusM, proximityOn],
  );
  // Markers narrow to the radius while proximity is on (same data as the list).
  const proxIncidents = useMemo(
    () => (proximityOn ? nearIncidents.map((n) => n.incident) : filteredIncidents),
    [proximityOn, nearIncidents, filteredIncidents],
  );
  const proxCameras = useMemo(
    () => (proximityOn ? nearCameras.map((n) => n.camera) : filteredCameras),
    [proximityOn, nearCameras, filteredCameras],
  );
  const proxSpeedControls = useMemo(
    () => (proximityOn ? nearSpeedControls.map((n) => n.control) : filteredSpeedControls),
    [proximityOn, nearSpeedControls, filteredSpeedControls],
  );

  const nearbyRows = useMemo(() => {
    const rows: Array<{
      kind: "incident" | "camera" | "radar";
      id: string;
      title: string;
      sub: string;
      distanceM: number;
      color: string;
      point: { lng: number; lat: number };
    }> = [
      ...nearIncidents.map((n) => ({
        kind: "incident" as const,
        id: n.incident.id,
        title: `${n.incident.road} · ${formatCategory(n.incident.category)}`,
        sub: [n.incident.province, n.incident.municipality].filter(Boolean).join(" · "),
        distanceM: n.distanceM,
        color: markerColorForIncident(n.incident.severity),
        point: n.point,
      })),
      ...nearCameras.map((n) => ({
        kind: "camera" as const,
        id: n.camera.id,
        title: n.camera.name,
        sub: [n.camera.road, n.camera.province].filter(Boolean).join(" · "),
        distanceM: n.distanceM,
        color: "#38BDF8",
        point: n.point,
      })),
      ...nearSpeedControls.map((n) => ({
        kind: "radar" as const,
        id: n.control.id,
        title: n.control.name,
        sub: [n.control.road, n.control.province, formatSpeedControlKind(n.control.kind), formatSpeedLimit(n.control.speedLimitKmh)].filter(Boolean).join(" · "),
        distanceM: n.distanceM,
        color: speedControlColor(n.control.kind),
        point: n.point,
      })),
    ];
    rows.sort((a, b) => a.distanceM - b.distanceM);
    return rows;
  }, [nearIncidents, nearCameras, nearSpeedControls]);


  const incidentCollection = useMemo(() => buildIncidentCollection(proxIncidents), [proxIncidents]);
  const cameraCollection = useMemo(() => buildCameraCollection(proxCameras), [proxCameras]);
  const speedControlPointCollection = useMemo(() => buildSpeedControlPointCollection(proxSpeedControls), [proxSpeedControls]);
  const speedControlLineCollection = useMemo(() => buildSpeedControlLineCollection(proxSpeedControls), [proxSpeedControls]);

  const viewportCounts = useMemo(() => {
    const rawCounts = {
      incidents: viewportBounds ? countFeaturesInViewport(incidentCollection.features, viewportBounds) : 0,
      cameras: viewportBounds ? countFeaturesInViewport(cameraCollection.features, viewportBounds) : 0,
      radars: viewportBounds
        ? countFeaturesInViewport(speedControlPointCollection.features, viewportBounds) + countFeaturesInViewport(speedControlLineCollection.features, viewportBounds)
        : 0,
    };
    return activeViewportCounts(rawCounts, layers);
  }, [viewportBounds, incidentCollection, cameraCollection, speedControlPointCollection, speedControlLineCollection, layers]);
  const viewportRadarLines = layers.radars && viewportBounds
    ? countFeaturesInViewport(speedControlLineCollection.features, viewportBounds)
    : 0;
  const totalVisible = viewportCounts.incidents + viewportCounts.cameras + viewportCounts.radars;

  const incidentById = useMemo(() => new Map(proxIncidents.map((i) => [i.id, i])), [proxIncidents]);
  const cameraById = useMemo(() => new Map(proxCameras.map((c) => [c.id, c])), [proxCameras]);
  const speedControlById = useMemo(() => new Map(proxSpeedControls.map((c) => [c.id, c])), [proxSpeedControls]);
  const detailRef = useRef<HTMLDivElement | null>(null);
  const lastSelectedKey = useRef<string | null>(null);

  // Preserve the selection across data refreshes while the record exists.
  useEffect(() => {
    if (!selected) return;
    if (selected.kind === "incident" && !incidentById.has(selected.id)) setSelected(null);
    if (selected.kind === "camera" && !cameraById.has(selected.id)) setSelected(null);
    if (selected.kind === "radar" && !speedControlById.has(selected.id)) setSelected(null);
  }, [incidentById, cameraById, speedControlById, selected]);

  const detail = resolveSelection(selected, {
    incident: (id) => incidentById.get(id) ?? null,
    camera: (id) => cameraById.get(id) ?? null,
    radar: (id) => speedControlById.get(id) ?? null,
  });
  const selectedIncident = detail?.kind === "incident" ? detail.record : null;
  const selectedCamera = detail?.kind === "camera" ? detail.record : null;
  const selectedRadar = detail?.kind === "radar" ? detail.record : null;

  const clearSelection = useCallback(() => setSelected(null), []);

  // Bring a new selection into view with the smallest possible scroll:
  // no movement at all when the panel is already visible.
  useEffect(() => {
    const key = selected ? `${selected.kind}:${selected.id}` : null;
    if (key === lastSelectedKey.current) return;
    lastSelectedKey.current = key;
    if (key && detailRef.current && typeof detailRef.current.scrollIntoView === "function") {
      try {
        detailRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } catch {
        // Older browsers: selection still renders, just without scrolling.
      }
    }
  }, [selected]);

  const filtersActive =
    !!incidentFilter.category || !!incidentFilter.province || !!incidentFilter.road || !!incidentFilter.freshness ||
    !!cameraFilter.province || !!cameraFilter.road ||
    !!speedControlFilter.province || !!speedControlFilter.road || !!speedControlFilter.kind;

  const clearFilters = () => {
    setIncidentFilter({});
    setCameraFilter({});
    setSpeedControlFilter({});
  };

  // Create the map once. Data flows through GeoJSON sources (setData), so
  // refreshes never rebuild the map, the style or the controls.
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

        const empty = { type: "FeatureCollection", features: [] } as unknown as GeoJSON.FeatureCollection;
        map.addSource(INCIDENTS_SOURCE, { type: "geojson", data: empty, cluster: true, clusterRadius: 48, clusterMaxZoom: 13 });
        map.addSource(CAMERAS_SOURCE, { type: "geojson", data: empty, cluster: true, clusterRadius: 60, clusterMaxZoom: 14 });
        map.addSource(SPEED_CONTROLS_SOURCE, { type: "geojson", data: empty, cluster: true, clusterRadius: 52, clusterMaxZoom: 13 });
        map.addSource(SPEED_CONTROLS_LINES_SOURCE, { type: "geojson", data: empty });
        map.addSource(SELECTED_SOURCE, { type: "geojson", data: empty });
        map.addSource(USER_SOURCE, { type: "geojson", data: empty });

        map.addLayer({
          id: "inc-clusters", type: "circle", source: INCIDENTS_SOURCE, filter: ["has", "point_count"],
          paint: {
            "circle-color": "#1A2230", "circle-stroke-color": "#FF6B35", "circle-stroke-width": 2,
            "circle-radius": ["step", ["get", "point_count"], 16, 50, 20, 200, 26],
          },
        });
        map.addLayer({
          id: "inc-cluster-count", type: "symbol", source: INCIDENTS_SOURCE, filter: ["has", "point_count"],
          layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 11, "text-font": ["Noto Sans Regular"] },
          paint: { "text-color": "#F1F5F9" },
        });
        map.addLayer({
          id: "inc-points", type: "circle", source: INCIDENTS_SOURCE, filter: ["!", ["has", "point_count"]],
          paint: {
            "circle-color": ["get", "color"], "circle-opacity": ["get", "opacity"],
            "circle-radius": 7, "circle-stroke-color": "#0B0E12", "circle-stroke-width": 2,
          },
        });
        map.addLayer({
          id: "cam-clusters", type: "circle", source: CAMERAS_SOURCE, filter: ["has", "point_count"],
          paint: {
            "circle-color": "#14202E", "circle-stroke-color": "#38BDF8", "circle-stroke-width": 2,
            "circle-radius": ["step", ["get", "point_count"], 15, 100, 19, 400, 24],
          },
        });
        map.addLayer({
          id: "cam-cluster-count", type: "symbol", source: CAMERAS_SOURCE, filter: ["has", "point_count"],
          layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 11, "text-font": ["Noto Sans Regular"] },
          paint: { "text-color": "#F1F5F9" },
        });
        map.addLayer({
          id: "cam-points", type: "circle", source: CAMERAS_SOURCE, filter: ["!", ["has", "point_count"]],
          paint: {
            "circle-color": "#38BDF8", "circle-radius": 6,
            "circle-stroke-color": "#0B0E12", "circle-stroke-width": 2,
          },
        });
        map.addLayer({
          id: "rad-clusters", type: "circle", source: SPEED_CONTROLS_SOURCE, filter: ["has", "point_count"],
          paint: {
            "circle-color": "#171226", "circle-stroke-color": "#A78BFA", "circle-stroke-width": 2,
            "circle-radius": ["step", ["get", "point_count"], 15, 100, 19, 400, 24],
          },
        });
        map.addLayer({
          id: "rad-cluster-count", type: "symbol", source: SPEED_CONTROLS_SOURCE, filter: ["has", "point_count"],
          layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 11, "text-font": ["Noto Sans Regular"] },
          paint: { "text-color": "#F1F5F9" },
        });
        map.addLayer({
          id: "rad-points", type: "circle", source: SPEED_CONTROLS_SOURCE, filter: ["!", ["has", "point_count"]],
          paint: {
            "circle-color": ["get", "color"], "circle-opacity": ["get", "opacity"],
            "circle-radius": 6, "circle-stroke-color": "#0B0E12", "circle-stroke-width": 2,
          },
        });
        // Section speed controls: real LineString geometry (no invented routes).
        map.addLayer({
          id: "rad-lines-casing", type: "line", source: SPEED_CONTROLS_LINES_SOURCE,
          paint: { "line-color": "#0B0E12", "line-width": 6, "line-opacity": 0.75 },
        });
        map.addLayer({
          id: "rad-lines", type: "line", source: SPEED_CONTROLS_LINES_SOURCE,
          paint: { "line-color": ["get", "color"], "line-width": 3.5, "line-opacity": ["get", "opacity"] },
        });
        map.addLayer({
          id: "rad-lines-hit", type: "line", source: SPEED_CONTROLS_LINES_SOURCE,
          paint: { "line-color": "#000000", "line-width": 14, "line-opacity": 0.01 },
        });
        map.addLayer({
          id: "selected-ring", type: "circle", source: SELECTED_SOURCE,
          paint: {
            "circle-color": "rgba(255,107,53,0.15)", "circle-stroke-color": "#FF6B35",
            "circle-stroke-width": 3, "circle-radius": 16,
          },
        });
        map.addLayer({
          id: "user-accuracy", type: "fill", source: USER_SOURCE, filter: ["==", ["get", "kind"], "accuracy"],
          paint: { "fill-color": "#38BDF8", "fill-opacity": 0.15 },
        });
        map.addLayer({
          id: "user-dot", type: "circle", source: USER_SOURCE, filter: ["==", ["get", "kind"], "user"],
          paint: {
            "circle-color": "#38BDF8", "circle-radius": 8,
            "circle-stroke-color": "#FFFFFF", "circle-stroke-width": 3,
          },
        });

        const zoomToCluster = (sourceId: string, e: maplibregl.MapMouseEvent) => {
          const features = map.queryRenderedFeatures(e.point, {
            layers: [sourceId === INCIDENTS_SOURCE ? "inc-clusters" : sourceId === CAMERAS_SOURCE ? "cam-clusters" : "rad-clusters"],
          });
          const feature = features[0];
          if (!feature?.properties) return;
          const clusterId = feature.properties["cluster_id"] as number;
          const source = map.getSource(sourceId) as maplibregl.GeoJSONSource;
          source.getClusterExpansionZoom(clusterId).then(
            (zoom) => {
              if (zoom == null) return;
              const geom = feature.geometry as GeoJSON.Point;
              map.easeTo({ center: geom.coordinates as [number, number], zoom, duration: 450 });
            },
            () => {},
          );
        };

        map.on("click", "inc-clusters", (e) => zoomToCluster(INCIDENTS_SOURCE, e));
        map.on("click", "cam-clusters", (e) => zoomToCluster(CAMERAS_SOURCE, e));
        map.on("click", "rad-clusters", (e) => zoomToCluster(SPEED_CONTROLS_SOURCE, e));
        map.on("click", "inc-points", (e) => {
          const feature = e.features?.[0];
          const id = feature?.properties?.["id"] as string | undefined;
          if (!id) return;
          setSelected({ kind: "incident", id });
          const geom = feature?.geometry as GeoJSON.Point | undefined;
          if (geom) map.easeTo({ center: geom.coordinates as [number, number], zoom: Math.max(map.getZoom(), 7), duration: 450 });
        });
        map.on("click", "cam-points", (e) => {
          const feature = e.features?.[0];
          const id = feature?.properties?.["id"] as string | undefined;
          if (!id) return;
          setSelected({ kind: "camera", id });
          const geom = feature?.geometry as GeoJSON.Point | undefined;
          if (geom) map.easeTo({ center: geom.coordinates as [number, number], zoom: Math.max(map.getZoom(), 7), duration: 450 });
        });
        map.on("click", "rad-points", (e) => {
          const feature = e.features?.[0];
          const id = feature?.properties?.["id"] as string | undefined;
          if (!id) return;
          setSelected({ kind: "radar", id });
          const geom = feature?.geometry as GeoJSON.Point | undefined;
          if (geom) map.easeTo({ center: geom.coordinates as [number, number], zoom: Math.max(map.getZoom(), 7), duration: 450 });
        });
        const onRadLineClick = (e: maplibregl.MapLayerMouseEvent) => {
          const feature = e.features?.[0];
          const id = feature?.properties?.["id"] as string | undefined;
          if (!id) return;
          setSelected({ kind: "radar", id });
          const geom = feature?.geometry as GeoJSON.LineString | undefined;
          const coords = geom?.coordinates?.filter((c): c is [number, number] => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]));
          if (coords && coords.length > 0) {
            const bounds = new maplibregl.LngLatBounds();
            for (const c of coords) bounds.extend(c as [number, number]);
            if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 80, maxZoom: 11, duration: 450 });
          }
        };
        map.on("click", "rad-lines-hit", onRadLineClick);
        map.on("click", "rad-lines", onRadLineClick);
        for (const layer of ["inc-clusters", "cam-clusters", "rad-clusters", "inc-points", "cam-points", "rad-points", "rad-lines", "rad-lines-hit"]) {
          map.on("mouseenter", layer, () => { map.getCanvas().style.cursor = "pointer"; });
          map.on("mouseleave", layer, () => { map.getCanvas().style.cursor = ""; });
        }

        layersReadyRef.current = true;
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
      mapRef.current?.remove();
      mapRef.current = null;
      layersReadyRef.current = false;
    };
  }, [styleUrl, usingDefaultStyle]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const updateViewport = () => {
      const bounds = map.getBounds();
      setViewportBounds({ west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() });
    };
    map.on("moveend", updateViewport);
    map.on("zoomend", updateViewport);
    map.on("resize", updateViewport);
    updateViewport();
    return () => {
      map.off("moveend", updateViewport);
      map.off("zoomend", updateViewport);
      map.off("resize", updateViewport);
    };
  }, [mapReady]);

  // Push data into the clustered sources without touching the map itself.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    try {
      (map.getSource(INCIDENTS_SOURCE) as maplibregl.GeoJSONSource)?.setData(
        incidentCollection as unknown as GeoJSON.FeatureCollection,
      );
      (map.getSource(CAMERAS_SOURCE) as maplibregl.GeoJSONSource)?.setData(
        cameraCollection as unknown as GeoJSON.FeatureCollection,
      );
      (map.getSource(SPEED_CONTROLS_SOURCE) as maplibregl.GeoJSONSource)?.setData(
        speedControlPointCollection as unknown as GeoJSON.FeatureCollection,
      );
      (map.getSource(SPEED_CONTROLS_LINES_SOURCE) as maplibregl.GeoJSONSource)?.setData(
        speedControlLineCollection as unknown as GeoJSON.FeatureCollection,
      );
    } catch {
      // Style reload raced the update; the next tick re-applies the data.
    }
  }, [incidentCollection, cameraCollection, speedControlPointCollection, speedControlLineCollection, mapReady]);

  // Layer visibility follows the toggles (no source rebuild).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    const apply = (ids: string[], on: boolean) => {
      for (const id of ids) {
        if (!map.getLayer(id)) continue;
        map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
      }
    };
    apply(["inc-clusters", "inc-cluster-count", "inc-points"], layers.incidents);
    apply(["cam-clusters", "cam-cluster-count", "cam-points"], layers.cameras);
    apply(["rad-clusters", "rad-cluster-count", "rad-points", "rad-lines", "rad-lines-casing", "rad-lines-hit"], layers.radars);
  }, [layers, mapReady]);

  // Selection ring follows the selected record's coordinates.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    const source = map.getSource(SELECTED_SOURCE) as maplibregl.GeoJSONSource | undefined;
    if (!source) return;
    let coords: [number, number] | null = null;
    if (selected?.kind === "incident") {
      const f = incidentCollection.features.find((x) => x.properties.id === selected.id);
      if (f) coords = f.geometry.coordinates;
    } else if (selected?.kind === "camera") {
      const f = cameraCollection.features.find((x) => x.properties.id === selected?.id);
      if (f) coords = f.geometry.coordinates;
    } else if (selected?.kind === "radar") {
      const fp = speedControlPointCollection.features.find((x) => x.properties.id === selected?.id);
      if (fp) {
        coords = fp.geometry.coordinates;
      } else {
        const fl = speedControlLineCollection.features.find((x) => x.properties.id === selected?.id);
        if (fl && fl.geometry.coordinates.length > 0) {
          coords = fl.geometry.coordinates[Math.floor(fl.geometry.coordinates.length / 2)] as [number, number];
        }
      }
    }
    try {
      source.setData({
        type: "FeatureCollection",
        features: coords ? [{ type: "Feature", geometry: { type: "Point", coordinates: coords }, properties: {} }] : [],
      } as unknown as GeoJSON.FeatureCollection);
    } catch {
      // Ignore transient style states; the next update re-applies.
    }
  }, [selected, incidentCollection, cameraCollection, speedControlPointCollection, speedControlLineCollection, incidentById, mapReady]);

  // User position marker + accuracy disc (GPS only, memory-only, no tracking).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    const source = map.getSource(USER_SOURCE) as maplibregl.GeoJSONSource | undefined;
    if (!source) return;
    const features: Array<{ type: "Feature"; geometry: object; properties: Record<string, string> }> = [];
    if (nearbyMode === "gps" && geo.position) {
      const { lat, lng, accuracy } = geo.position;
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: { kind: "user" },
      });
      const ring = accuracy != null ? accuracyRing({ lat, lng }, accuracy) : [];
      if (ring.length > 0) {
        features.push({
          type: "Feature",
          geometry: { type: "Polygon", coordinates: [ring] },
          properties: { kind: "accuracy" },
        });
      }
    }
    try {
      source.setData({
        type: "FeatureCollection",
        features,
      } as unknown as GeoJSON.FeatureCollection);
    } catch {
      // Ignore transient style states; the next update re-applies.
    }
  }, [nearbyMode, geo.position, mapReady]);

  // Published speed controls render through the clustered GeoJSON source
  // (same pattern as incidents/cameras). No DOM markers, no demo positions.

  // Deep link from global search (?centrar=<id>): center, enable the layer
  // and select the record. Only records present in the loaded map data can
  // be focused; anything else is ignored (never an invented position).
  const focusDoneRef = useRef(false);
  useEffect(() => {
    if (!mapReady || focusDoneRef.current || !focusId) return;
    const map = mapRef.current;
    if (!map) return;
    const inPointCollection = (
      col: { features: Array<{ properties: { id: string }; geometry: { coordinates: [number, number] } }> },
      kind: "incident" | "camera" | "radar",
    ) => {
      const f = col.features.find((x) => x.properties.id === focusId);
      return f ? { kind, coords: f.geometry.coordinates, line: null as [number, number][] | null } : null;
    };
    const lineHit = speedControlLineCollection.features.find((x) => x.properties.id === focusId);
    const hit =
      inPointCollection(incidentCollection, "incident") ??
      inPointCollection(cameraCollection, "camera") ??
      inPointCollection(speedControlPointCollection, "radar") ??
      (lineHit ? { kind: "radar" as const, coords: lineHit.geometry.coordinates[Math.floor(lineHit.geometry.coordinates.length / 2)] as [number, number], line: lineHit.geometry.coordinates as [number, number][] } : null);
    if (!hit) return;
    focusDoneRef.current = true;
    setLayers((prev) => ({
      ...prev,
      incidents: hit.kind === "incident" ? true : prev.incidents,
      cameras: hit.kind === "camera" ? true : prev.cameras,
      radars: hit.kind === "radar" ? true : prev.radars,
    }));
    setSelected({ kind: hit.kind, id: focusId });
    if (hit.line && hit.line.length > 1) {
      const bounds = new maplibregl.LngLatBounds();
      for (const c of hit.line) bounds.extend(c);
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 80, maxZoom: 11, duration: 600 });
      else map.easeTo({ center: hit.coords, zoom: Math.max(map.getZoom(), 10), duration: 600 });
    } else {
      map.easeTo({ center: hit.coords, zoom: Math.max(map.getZoom(), 10), duration: 600 });
    }
  }, [mapReady, focusId, incidentCollection, cameraCollection, speedControlPointCollection, speedControlLineCollection]);

  // Fit bounds once when incident points are available.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || hasFitRef.current) return;
    // A search deep link owns the initial viewport; don't fight it.
    if (focusId) {
      hasFitRef.current = true;
      return;
    }
    if (incidentCollection.features.length === 0) return;
    hasFitRef.current = true;
    if (incidentCollection.features.length === 1) {
      map.easeTo({ center: incidentCollection.features[0].geometry.coordinates, zoom: 7, duration: 400 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const f of incidentCollection.features) bounds.extend(f.geometry.coordinates);
    map.fitBounds(bounds, { padding: 50, maxZoom: 8, duration: 400 });
  }, [incidentCollection, mapReady, focusId]);

  const toggleLayer = (key: LayerKey) => setLayers((prev) => ({ ...prev, [key]: !prev[key] }));

  const incidentsWithoutGeometry = proxIncidents.length - incidentCollection.features.length;

  // "Mi ubicación": first tap requests the position, later taps recenter.
  // Geolocation is always user-initiated; nothing is tracked or stored.
  const locateMe = useCallback(() => {
    const map = mapRef.current;
    if (geo.status === "available" && geo.position && nearbyMode === "gps") {
      if (map) map.easeTo({ center: [geo.position.lng, geo.position.lat], zoom: Math.max(map.getZoom(), 12), duration: 600 });
      return;
    }
    setNearbyMode("gps");
    void geo.request();
  }, [geo, nearbyMode]);

  // Center on each new GPS fix (first grant and manual refreshes).
  useEffect(() => {
    if (nearbyMode !== "gps" || !geo.position) return;
    const map = mapRef.current;
    if (map) map.easeTo({ center: [geo.position.lng, geo.position.lat], zoom: Math.max(map.getZoom(), 12), duration: 600 });
  }, [nearbyMode, geo.position]);

  const selectNearbyRow = useCallback((row: { kind: "incident" | "camera" | "radar"; id: string; point: { lng: number; lat: number } }) => {
    setSelected({ kind: row.kind, id: row.id });
    const map = mapRef.current;
    if (map) map.easeTo({ center: [row.point.lng, row.point.lat], zoom: Math.max(map.getZoom(), 10), duration: 450 });
  }, []);

  const selectClass = "h-9 w-full rounded-lg border border-border bg-background/50 px-2 text-xs text-text-primary focus:border-brand/60 focus:outline-none";

  return (
    <div className="mx-auto max-w-[1800px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div className="relative overflow-hidden rounded-3xl border border-white/[0.07] bg-[radial-gradient(ellipse_60%_80%_at_10%_0%,rgba(255,107,53,0.12),transparent_55%),linear-gradient(180deg,rgba(17,24,33,0.9),rgba(10,14,19,0.95))] px-5 py-6 sm:px-7">
        <div className="pointer-events-none absolute right-0 top-0 h-56 w-56 rounded-full bg-information/[0.06] blur-[80px]" aria-hidden />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">
              <span className="h-px w-5 bg-brand/70" aria-hidden />
              Mapa de red
            </p>
            <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-text-primary sm:text-4xl">Mapa interactivo</h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
              Incidencias, cámaras y controles de velocidad sobre cartografía real. Filtra por capa y explora el estado de la red española.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-text-secondary">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5">
              <LocateFixed className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
              {isDemo
                ? "Fuente no disponible"
                : <><span className={incidentsFreshness.tone === "warning" ? "text-warning" : incidentsFreshness.tone === "success" ? "text-success" : "text-text-secondary"}>{incidentsFreshness.label}</span>{primary?.lastSuccessAt ? <span className="text-white/20"> · </span> : ""}{primary?.lastSuccessAt ? `Lectura: ${formatDate(primary.lastSuccessAt)}` : ""}</>}
            </span>
            <button
              type="button"
              onClick={refreshNow}
              disabled={refreshing}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/[0.10] bg-white/[0.03] px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-white/[0.06] hover:text-text-primary disabled:opacity-50"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} aria-hidden="true" />
              {refreshing ? "Actualizando…" : "Actualizar"}
            </button>
          </div>
        </div>
      </div>

      <p className="text-xs text-text-secondary" role="status">
        {lastUpdated ? `Última actualización de datos: ${formatDate(lastUpdated)}` : "Fecha de actualización de datos no disponible"}
        {refreshing ? " · comprobando…" : ""}.
        {statusError && !isDemo ? " Aviso: no se pudieron actualizar algunos datos." : ""}
      </p>
      {!isDemo && (mapOverall === "stale" || mapOverall === "mixed") && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>
            Puede haber datos desactualizados{staleMapSources.length > 0 ? ` (${staleMapSources.join(", ")})` : ""}.
            {primary?.lastSuccessAt ? ` Última lectura correcta de incidencias: ${formatDate(primary.lastSuccessAt)}.` : ""}
          </span>
        </div>
      )}
      {!isDemo && mapOverall === "unavailable" && (
        <div className="flex items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary" role="status">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <span>No se confirma una lectura correcta reciente de las fuentes.</span>
        </div>
      )}

      <div className="flex items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-information" aria-hidden="true" />
        <span>
          Incidencias: {isDemo ? "no disponibles" : `${viewportCounts.incidents} en vista (${filteredIncidents.length} cargadas de ${total} ${isTruncated ? "registros publicados" : "incidencias únicas consolidadas"})`}.
          {incidentsWithoutGeometry > 0 && (
            <> {incidentsWithoutGeometry} sin geometría solo en <Link href="/incidencias" className="font-medium text-brand hover:text-brand-soft">listado</Link>.</>
          )}
            {" "}Cámaras: {camerasMode === "demo-fallback" ? "no disponibles" : `${viewportCounts.cameras} en vista (catálogo: ${camerasTotal})`}.
            {" "}Controles: {speedControlsMode === "demo-fallback" ? "no disponibles" : speedControlsPartial ? `carga parcial (${viewportCounts.radars} en vista; ${speedControls.length} cargados de ${speedControlsTotal} publicados)` : `${viewportCounts.radars} en vista (${speedControlsTotal} publicados; ${viewportRadarLines} tramos en vista)`}.
            {isTruncated && <span className="text-warning"> El mapa muestra una carga parcial por el límite de seguridad; quedan {Math.max(0, total - incidents.length)} incidencias sin cargar.</span>}
            {camerasTruncated && <span className="text-warning"> Carga parcial de cámaras por el límite de seguridad.</span>}
          </span>
        </div>
      {error && !isDemo && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>No se ha podido actualizar la fuente en este momento. Los datos mostrados pueden estar incompletos.</span>
        </div>
      )}
      {camerasError && camerasMode !== "demo-fallback" && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>No se ha podido actualizar la fuente de cámaras en este momento.</span>
        </div>
      )}
      {speedControlsError && speedControlsMode !== "demo-fallback" && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>No se ha podido actualizar la fuente de controles en este momento.</span>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="order-2 space-y-5 xl:order-1 xl:col-span-4">
          {selected && (
            <div ref={detailRef}>
              <Panel className="border-brand/25">
                <div className="border-b border-border px-4 py-4 sm:px-5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold text-text-primary">Elemento seleccionado</h2>
                    <button
                      type="button"
                      onClick={clearSelection}
                      aria-label="Limpiar selección"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="mt-1 text-sm text-text-secondary">Detalle del marcador seleccionado.</p>
                </div>
                <div className="p-4 sm:p-5">
                  {!(selectedIncident || selectedCamera || selectedRadar) && (
                    <p className="text-sm text-text-secondary">El elemento ya no está visible con los filtros o datos actuales.</p>
                  )}
                  {selectedIncident && (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: markerColorForIncident(selectedIncident.severity) }} aria-hidden="true" />
                        <p className="text-sm font-medium text-text-primary">{selectedIncident.road} · {formatCategory(selectedIncident.category)}</p>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-text-secondary">{formatStatus(selectedIncident.status)} · {selectedIncident.freshness === "live" ? "Actualizado" : selectedIncident.freshness === "stale" ? "Desactualizado" : "No disponible"}</span>
                        <div className="flex items-center gap-2">
                          {selectedIncident.lifecycle ? <LifecycleBadge lifecycle={selectedIncident.lifecycle} /> : null}
                          <SeverityBadge severity={selectedIncident.severity} />
                        </div>
                      </div>
                      <p className="text-sm text-text-primary">{selectedIncident.title}</p>
                      {selectedIncident.description && (
                        <p className="text-xs leading-relaxed text-text-secondary">{humanizeIncidentDescription(selectedIncident.description)}</p>
                      )}
                      <dl className="space-y-1.5 text-xs">
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Ubicación</dt><dd className="text-right text-text-primary">{formatKilometerText(selectedIncident.location || selectedIncident.province || "—")}</dd></div>
                        {selectedIncident.municipality && <div className="flex justify-between gap-2"><dt className="text-text-secondary">Municipio</dt><dd className="text-right text-text-primary">{selectedIncident.municipality}</dd></div>}
                        {selectedIncident.direction && <div className="flex justify-between gap-2"><dt className="text-text-secondary">Sentido</dt><dd className="text-right text-text-primary">{formatCameraDirection(selectedIncident.direction)}</dd></div>}
                        {laneLabel(selectedIncident.laneInfo) && <div className="flex justify-between gap-2"><dt className="text-text-secondary">Carriles</dt><dd className="text-right text-text-primary">{laneLabel(selectedIncident.laneInfo)}</dd></div>}
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Publicación origen</dt><dd className="text-right text-text-primary">{formatDate(selectedIncident.reportedAt)}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Actualización origen</dt><dd className="text-right text-text-primary">{formatDate(selectedIncident.updatedAt)}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Observada por Nomecontroles</dt><dd className="text-right text-text-primary">{formatDate(selectedIncident.observedAt)}</dd></div>
                        {selectedIncident.firstSeenAt ? (
                          <div className="flex justify-between gap-2"><dt className="text-text-secondary">Detectada</dt><dd className="text-right text-text-primary">{formatDate(selectedIncident.firstSeenAt)}</dd></div>
                        ) : selectedIncident.reportedAt ? (
                          <div className="flex justify-between gap-2"><dt className="text-text-secondary">Reporte aprox.</dt><dd className="text-right text-text-primary">{formatDate(selectedIncident.reportedAt)}</dd></div>
                        ) : null}
                        {selectedIncident.resolvedAt ? (
                          <div className="flex justify-between gap-2"><dt className="text-text-secondary">Resuelta</dt><dd className="text-right text-text-primary">{formatDate(selectedIncident.resolvedAt)}</dd></div>
                        ) : null}
                      </dl>
                      <FreshnessLabel freshness={selectedIncident.freshness} updatedAt={selectedIncident.updatedAt ?? selectedIncident.observedAt ?? ""} sourceName={selectedIncident.source.name} />
                      <Link href={`/incidencias/${encodeURIComponent(selectedIncident.id)}`} className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:text-brand-soft">
                        Ver detalle <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </div>
                  )}

                  {selectedCamera && (
                    <div className="max-h-[480px] space-y-2 overflow-y-auto rounded-lg border border-border-subtle bg-background/40 p-3 scrollbar-thin">
                      <CameraImage
                        src={selectedCamera.imageUrl}
                        alt={`Vista de la cámara ${selectedCamera.name}`}
                        live={camerasMode !== "demo-fallback"}
                        className="aspect-video w-full rounded-md"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <CameraStatusBadge status={selectedCamera.status} />
                        <button
                          type="button"
                          onClick={() => toggleFavoriteCamera(selectedCamera)}
                          className={cn("inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors", isFavoriteCamera(selectedCamera) ? "border-brand/30 bg-brand/10 text-brand" : "border-border-subtle bg-surface/60 text-text-secondary hover:text-text-primary")}
                          aria-label={isFavoriteCamera(selectedCamera) ? `Quitar ${selectedCamera.name} de favoritas` : `Guardar ${selectedCamera.name} en favoritas`}
                          aria-pressed={isFavoriteCamera(selectedCamera)}
                          title={isFavoriteCamera(selectedCamera) ? "Quitar de favoritas" : "Guardar en favoritas"}
                        >
                          <Star className={cn("h-3.5 w-3.5", isFavoriteCamera(selectedCamera) && "fill-current")} aria-hidden="true" />
                          {isFavoriteCamera(selectedCamera) ? "Guardada" : "Guardar"}
                        </button>
                      </div>
                      <dl className="space-y-1.5 text-xs">
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Carretera</dt><dd className="text-right text-text-primary">{selectedCamera.road}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Provincia</dt><dd className="text-right text-text-primary">{selectedCamera.province || "—"}</dd></div>
                        {selectedCamera.kilometerPoint != null && <div className="flex justify-between gap-2"><dt className="text-text-secondary">Punto kilométrico</dt><dd className="text-right text-text-primary">{formatKilometerPoint(selectedCamera.kilometerPoint) ?? selectedCamera.kilometerPoint}</dd></div>}
                        {selectedCamera.direction && <div className="flex justify-between gap-2"><dt className="text-text-secondary">Sentido</dt><dd className="text-right text-text-primary">{formatCameraDirection(selectedCamera.direction)}</dd></div>}
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Catálogo observado</dt><dd className="text-right text-text-primary">{formatDate(selectedCamera.observedAt ?? selectedCamera.updatedAt)}</dd></div>
                      </dl>
                        <p className="text-[11px] text-text-secondary">Hora de captura no confirmada por DGT. {camerasMode === "demo-fallback" ? "Fuente: datos de ejemplo." : "Fuente: DGT."}</p>
                      {selectedCamera.imageAvailability?.checkedAt ? (
                        <p className="text-[11px] text-text-secondary">Comprobación de imagen: {selectedCamera.imageAvailability.status === "available" ? "disponible" : selectedCamera.imageAvailability.status === "unavailable" ? "no disponible" : selectedCamera.imageAvailability.status === "stale_check" ? "comprobación antigua" : "desconocida"} ({formatDateTime(selectedCamera.imageAvailability.checkedAt)}).</p>
                      ) : null}
                      <Link href={`/camaras?camara=${encodeURIComponent(selectedCamera.id)}`} className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:text-brand-soft">
                        Ver ficha de cámara <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </div>
                  )}

                  {selectedRadar && (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: speedControlColor(selectedRadar.kind) }} aria-hidden="true" />
                        <p className="text-sm font-medium text-text-primary">{formatKilometerText(selectedRadar.name)}</p>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-text-secondary">{formatSpeedControlKind(selectedRadar.kind)}</span>
                        <span className="text-xs text-text-secondary">{selectedRadar.freshness === "live" ? "Actualizado" : selectedRadar.freshness === "stale" ? "Desactualizado" : "No disponible"}</span>
                      </div>
                      <dl className="space-y-1.5 text-xs">
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Carretera</dt><dd className="text-right text-text-primary">{selectedRadar.road}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Límite publicado</dt><dd className="text-right text-text-primary">{formatSpeedLimit(selectedRadar.speedLimitKmh)}</dd></div>
                        {selectedRadar.kilometerPoint != null && (
                          <div className="flex justify-between gap-2"><dt className="text-text-secondary">Punto kilométrico</dt><dd className="text-right text-text-primary">
                            {selectedRadar.kind === "section" && selectedRadar.kilometerPointEnd != null
                              ? `${formatKilometerPoint(selectedRadar.kilometerPoint)} – ${formatKilometerPoint(selectedRadar.kilometerPointEnd)}`
                              : formatKilometerPoint(selectedRadar.kilometerPoint)}
                          </dd></div>
                        )}
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Provincia</dt><dd className="text-right text-text-primary">{selectedRadar.province || "—"}</dd></div>
                        {selectedRadar.direction && <div className="flex justify-between gap-2"><dt className="text-text-secondary">Sentido</dt><dd className="text-right text-text-primary">{formatCameraDirection(selectedRadar.direction)}</dd></div>}
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Publicación origen</dt><dd className="text-right text-text-primary">{formatDate(selectedRadar.feedPublicationTime)}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-text-secondary">Observada por Nomecontroles</dt><dd className="text-right text-text-primary">{formatDate(selectedRadar.observedAt)}</dd></div>
                      </dl>
                      <FreshnessLabel freshness={selectedRadar.freshness} updatedAt={selectedRadar.observedAt ?? ""} sourceName="DGT (radares fijos y tramos de velocidad media)" />
                      <p className="text-[11px] leading-relaxed text-text-secondary">
                        {selectedRadar.kind === "section"
                          ? "Tramo de velocidad media publicado por la DGT. El inicio y el final son aproximados según el segmento publicado; la publicación no confirma equipos instalados ni actividad operativa."
                          : "Localización de radar fijo publicada por la DGT. La publicación no confirma actividad operativa."}
                        {" "}La DGT no publica límites de velocidad en esta fuente.
                      </p>
                      <Link href="/controles" className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:text-brand-soft">
                        Ver catálogo de controles <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </div>
                  )}
                </div>
              </Panel>
            </div>
          )}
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
                { key: "incidents" as const, label: "Incidencias", count: viewportCounts.incidents, icon: AlertTriangle, color: "text-brand", note: isDemo ? "fuente no disponible" : "DGT" },
                { key: "cameras" as const, label: "Cámaras", count: viewportCounts.cameras, icon: Camera, color: "text-information", note: camerasMode === "demo-fallback" ? "fuente no disponible" : "DGT" },
                { key: "radars" as const, label: "Radares y tramos de velocidad", count: viewportCounts.radars, icon: Radar, color: "text-[#A78BFA]", note: speedControlsMode === "demo-fallback" ? "fuente no disponible" : speedControlsPartial ? "carga parcial" : "DGT" },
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
                        <span className="block text-xs text-text-secondary">{layer.count} en vista ({layer.note})</span>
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

          <Panel>
            <div className="border-b border-border px-4 py-4 sm:px-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Filter className="h-4 w-4 text-brand" aria-hidden="true" />
                  <h2 className="font-display text-base font-semibold text-text-primary">Filtros</h2>
                </div>
                {filtersActive && (
                  <button type="button" onClick={clearFilters} className="text-xs font-medium text-brand hover:text-brand-soft">
                    Limpiar
                  </button>
                )}
              </div>
              <p className="mt-1 text-sm text-text-secondary">Afectan a marcadores y recuentos.</p>
            </div>
            <div className="space-y-3 p-4 sm:p-5">
              <div>
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-[0.1em] text-text-secondary">Incidencias</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-text-secondary">Tipo</span>
                    <select className={selectClass} value={incidentFilter.category ?? ""} onChange={(e) => setIncidentFilter((f) => ({ ...f, category: e.target.value || undefined }))}>
                      <option value="">Todos</option>
                      {incidentOptions.categories.map((c) => <option key={c} value={c}>{formatCategory(c)}</option>)}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-text-secondary">Estado</span>
                    <select className={selectClass} value={incidentFilter.freshness ?? ""} onChange={(e) => setIncidentFilter((f) => ({ ...f, freshness: (e.target.value || undefined) as IncidentMapFilter["freshness"] }))}>
                      <option value="">Vigentes y desactualizados</option>
                      <option value="live">Vigentes</option>
                      <option value="stale">Desactualizados</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-text-secondary">Provincia</span>
                    <select className={selectClass} value={incidentFilter.province ?? ""} onChange={(e) => setIncidentFilter((f) => ({ ...f, province: e.target.value || undefined }))}>
                      <option value="">Todas</option>
                      {incidentOptions.provinces.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-text-secondary">Carretera</span>
                    <select className={selectClass} value={incidentFilter.road ?? ""} onChange={(e) => setIncidentFilter((f) => ({ ...f, road: e.target.value || undefined }))}>
                      <option value="">Todas</option>
                      {incidentOptions.roads.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  </label>
                </div>
              </div>
              <div>
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-[0.1em] text-text-secondary">Cámaras</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-text-secondary">Provincia</span>
                    <select className={selectClass} value={cameraFilter.province ?? ""} onChange={(e) => setCameraFilter((f) => ({ ...f, province: e.target.value || undefined }))}>
                      <option value="">Todas</option>
                      {cameraOptions.provinces.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-text-secondary">Carretera</span>
                    <select className={selectClass} value={cameraFilter.road ?? ""} onChange={(e) => setCameraFilter((f) => ({ ...f, road: e.target.value || undefined }))}>
                      <option value="">Todas</option>
                      {cameraOptions.roads.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  </label>
                </div>
              </div>
              <div>
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-[0.1em] text-text-secondary">Radares y tramos de velocidad</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-text-secondary">Tipo</span>
                    <select className={selectClass} value={speedControlFilter.kind ?? ""} onChange={(e) => setSpeedControlFilter((f) => ({ ...f, kind: (e.target.value || undefined) as SpeedControlMapFilter["kind"] }))}>
                      <option value="">Fijos + tramos</option>
                      <option value="fixed">Radares fijos</option>
                      <option value="section">Tramos</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-text-secondary">Provincia</span>
                    <select className={selectClass} value={speedControlFilter.province ?? ""} onChange={(e) => setSpeedControlFilter((f) => ({ ...f, province: e.target.value || undefined }))}>
                      <option value="">Todas</option>
                      {speedControlOptions.provinces.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </label>
                  <label className="block col-span-2">
                    <span className="mb-1 block text-[11px] text-text-secondary">Carretera</span>
                    <select className={selectClass} value={speedControlFilter.road ?? ""} onChange={(e) => setSpeedControlFilter((f) => ({ ...f, road: e.target.value || undefined }))}>
                      <option value="">Todas</option>
                      {speedControlOptions.roads.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  </label>
                </div>
              </div>
            </div>
          </Panel>

          <Panel>
            <div className="border-b border-border px-4 py-4 sm:px-5">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-brand" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-text-primary">Cerca de mí</h2>
              </div>
              <p className="mt-1 text-sm text-text-secondary">Incidencias, cámaras y controles próximos, por distancia.</p>
            </div>
            <div className="space-y-3 p-4 sm:p-5">
              {!activeCenter && (
                <>
                  <button
                    type="button"
                    onClick={locateMe}
                    disabled={geo.status === "requesting"}
                    className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-[#11161C] transition-colors hover:bg-brand-soft disabled:opacity-60"
                  >
                    {geo.status === "requesting" ? (
                      <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <LocateFixed className="h-4 w-4" aria-hidden="true" />
                    )}
                    {geo.status === "requesting" ? "Solicitando ubicación…" : "Usar mi ubicación"}
                  </button>
                  {geo.status === "requesting" && (
                    <p className="text-xs text-text-secondary">El navegador te pedirá permiso. Sin tu confirmación no se hace nada.</p>
                  )}
                  {(geo.status === "denied" || geo.status === "unavailable") && (
                    <p className="text-xs text-warning">{geo.error ?? "Ubicación no disponible."}</p>
                  )}
                  <div className="flex items-center gap-3 text-[11px] text-text-secondary" aria-hidden="true">
                    <span className="h-px flex-1 bg-border-subtle" />
                    <span>o elige una zona</span>
                    <span className="h-px flex-1 bg-border-subtle" />
                  </div>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-text-secondary">Provincia (centro aproximado)</span>
                    <select
                      className={selectClass}
                      value={zoneProvince}
                      onChange={(e) => {
                        const v = e.target.value;
                        setZoneProvince(v);
                        setNearbyMode(v ? "zone" : null);
                      }}
                    >
                      <option value="">Sin zona</option>
                      {cameraOptions.provinces.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </label>
                  {zoneCenter && (
                    <p className="text-xs text-text-secondary">
                      Centro aproximado ({zoneCenter.count} cámaras con datos en {zoneProvince}). No es una localidad confirmada.
                    </p>
                  )}
                  <p className="text-[11px] leading-relaxed text-text-secondary/80">
                    {GPS_PRIVACY_NOTE} {tileProviderNote()}
                  </p>
                </>
              )}

              {activeCenter && (
                <>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-background/40 px-3 py-2">
                    <p className="min-w-0 truncate text-xs text-text-primary">
                      {nearbyMode === "gps"
                        ? <>Centro: tu ubicación{geo.position?.accuracy != null && <> (±{Math.round(geo.position.accuracy)} m)</>}</>
                        : <>Centro: zona aprox. {zoneProvince}{zoneCenter && <> ({zoneCenter.count} cámaras)</>}</>}
                    </p>
                    <button
                      type="button"
                      onClick={() => { setNearbyMode(null); setZoneProvince(""); geo.clear(); }}
                      className="shrink-0 text-xs font-medium text-brand hover:text-brand-soft"
                    >
                      Quitar
                    </button>
                  </div>
                  <div className="grid grid-cols-2 items-end gap-2">
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-text-secondary">Radio</span>
                      <select
                        className={selectClass}
                        value={String(nearbyRadiusM)}
                        onChange={(e) => setNearbyRadiusM(Number(e.target.value))}
                      >
                        {RADIUS_OPTIONS.map((r) => <option key={r.meters} value={r.meters}>{r.label}</option>)}
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => setNearbyOn((v) => !v)}
                      aria-pressed={proximityOn}
                      className={cn("flex h-9 items-center justify-between rounded-lg border px-3 text-left transition-colors", proximityOn ? "border-brand/40 bg-brand/10" : "border-border text-text-secondary opacity-80 hover:opacity-100")}
                    >
                      <span className="text-xs font-medium text-text-primary">Cercanía</span>
                      <span className={cn("relative h-5 w-9 rounded-full border transition-colors", proximityOn ? "border-brand/40 bg-brand/30" : "border-border bg-background")} aria-hidden="true">
                        <span className={cn("absolute top-0.5 h-3.5 w-3.5 rounded-full transition-transform", proximityOn ? "left-[18px] bg-brand" : "left-0.5 bg-text-secondary")} />
                      </span>
                    </button>
                  </div>
                  {proximityOn ? (
                    <>
                      <p className="text-xs text-text-secondary" role="status">
                        {nearbyRows.length === 0
                          ? `Sin elementos en ${RADIUS_OPTIONS.find((r) => r.meters === nearbyRadiusM)?.label ?? ""}. Prueba con un radio mayor.`
                          : `${nearIncidents.length} incidencias · ${nearCameras.length} cámaras · ${nearSpeedControls.length} controles en ${RADIUS_OPTIONS.find((r) => r.meters === nearbyRadiusM)?.label ?? ""}.`}
                      </p>
                      {nearbyRows.length > 0 && (
                        <ul className="max-h-72 space-y-1 overflow-y-auto pr-1 scrollbar-thin">
                          {nearbyRows.slice(0, 100).map((row) => (
                            <li key={`${row.kind}:${row.id}`}>
                              <button
                                type="button"
                                onClick={() => selectNearbyRow(row)}
                                className="flex w-full items-center gap-2.5 rounded-lg border border-transparent px-2 py-2 text-left transition-colors hover:border-border-subtle hover:bg-surface-raised/50"
                              >
                                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color }} aria-hidden="true" />
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center gap-1.5 truncate text-xs font-medium text-text-primary">
                                    {row.kind === "camera" && <Camera className="h-3 w-3 shrink-0 text-information" aria-hidden="true" />}
                                    <span className="truncate">{row.title}</span>
                                  </span>
                                  {row.sub && <span className="block truncate text-[11px] text-text-secondary">{row.sub}</span>}
                                </span>
                                <span className="shrink-0 text-[11px] font-medium text-text-secondary">{formatDistance(row.distanceM)}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {nearbyRows.length > 100 && (
                        <p className="text-[11px] text-text-secondary">Mostrando 100 de {nearbyRows.length} resultados.</p>
                      )}
                    </>
                  ) : (
                    <p className="text-xs text-text-secondary">Proximidad en pausa: el mapa vuelve a mostrar todo el catálogo filtrado.</p>
                  )}
                </>
              )}
            </div>
          </Panel>

        </div>

        <div className="order-1 xl:order-2 xl:col-span-8">
          <Panel className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
              <div className="flex items-center gap-2 text-sm text-text-secondary">
                <MapPin className="h-4 w-4" aria-hidden="true" />
                <span>España · {totalVisible} elementos visibles{filtersActive || proximityOn ? " (filtrado)" : ""} ({viewportRadarLines} tramos en vista) · {viewportCounts.incidents} incidencias en vista</span>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-text-secondary"><span className="h-2 w-2 rounded-full bg-critical" />Crítica</span>
                <span className="inline-flex items-center gap-1.5 text-text-secondary"><span className="h-2 w-2 rounded-full bg-brand" />Moderada</span>
                <span className="inline-flex items-center gap-1.5 text-text-secondary"><span className="h-2 w-2 rounded-full bg-information" />Cámara</span>
                <span className="inline-flex items-center gap-1.5 text-text-secondary"><span className="h-2 w-2 rounded-full bg-[#A78BFA]" />Radar fijo</span>
                <span className="inline-flex items-center gap-1.5 text-text-secondary"><span className="h-2 w-2 rounded-full bg-[#2DD4B6]" />Tramo</span>
              </div>
            </div>
            <div className="relative">
              <div ref={containerRef} className="h-[480px] w-full bg-[#0A1017] sm:h-[620px] lg:h-[760px] xl:h-[820px]" aria-label="Mapa interactivo de tráfico" role="application" />
              {mapError && (
                <div className="absolute left-3 right-3 top-3 max-w-md rounded-lg border border-warning/25 bg-[#0F141A]/95 px-3 py-2.5 text-xs leading-relaxed text-text-secondary shadow-sm">
                  <div className="flex items-start gap-2">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                    <span className="min-w-0 break-words">{mapError}</span>
                  </div>
                </div>
              )}
              {!mapReady && !mapError && (
                <div className="absolute inset-0 flex items-center justify-center bg-[#0D1218]/60">
                  <div className="rounded-lg border border-border bg-surface/95 px-4 py-3 text-sm text-text-secondary">Cargando mapa...</div>
                </div>
              )}
              <div className="absolute bottom-3 left-3 z-10">
                <button
                  type="button"
                  onClick={locateMe}
                  title={geo.position && nearbyMode === "gps" ? "Centrar en mi ubicación" : "Usar mi ubicación"}
                  aria-label={geo.position && nearbyMode === "gps" ? "Centrar en mi ubicación" : "Usar mi ubicación"}
                  className={cn(
                    "flex h-10 w-10 items-center justify-center rounded-full border shadow-lg transition-colors",
                    nearbyMode === "gps" && geo.position
                      ? "border-brand/50 bg-brand/20 text-brand"
                      : "border-border bg-[#0F141A]/90 text-text-secondary hover:text-text-primary",
                  )}
                >
                  {geo.status === "requesting" ? (
                    <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <LocateFixed className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
            <div className="border-t border-border px-4 py-3 text-[11px] leading-relaxed text-text-secondary sm:px-5">
              {usingDefaultStyle ? (
                <span>Mapa base: <span className="text-text-primary">OpenFreeMap</span> y cartografía de OpenStreetMap. La atribución se muestra en el mapa.</span>
              ) : (
                <span>El mapa utiliza la cartografía publicada por Nomecontroles. La atribución se muestra en el mapa.</span>
              )}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
