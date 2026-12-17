import type { Camera, Incident, SpeedControl } from "@/types/traffic";

export type StatItem = { label: string; value: number; share?: number };
export type RankedItem = { label: string; value: number; share?: number };

export function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

export function normalizeLabel(value: string | null | undefined, fallback = "Sin dato"): string {
  const v = (value ?? "").trim();
  return v ? v : fallback;
}

export function distribution<T>(items: T[], getKey: (item: T) => string | null | undefined, fallback = "Sin dato"): StatItem[] {
  const map = new Map<string, number>();
  for (const item of items) {
    const key = normalizeLabel(getKey(item), fallback);
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  const total = items.length;
  return [...map.entries()]
    .map(([label, value]) => ({ label, value, share: total > 0 ? value / total : 0 }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "es"));
}

export function topN(items: StatItem[], n: number): StatItem[] {
  return items.slice(0, n);
}

export function uniqueCount<T>(items: T[], getKey: (item: T) => string | null | undefined): number {
  const set = new Set<string>();
  for (const item of items) {
    const v = (getKey(item) ?? "").trim();
    if (v) set.add(v.toLowerCase());
  }
  return set.size;
}

export function countBy<T>(items: T[], pred: (item: T) => boolean): number {
  let n = 0;
  for (const item of items) if (pred(item)) n++;
  return n;
}

export interface StatsDatasetMeta {
  total: number;
  loaded: number;
  isComplete: boolean;
  isPartial: boolean;
  isTruncated: boolean;
  mode: "live" | "demo-fallback";
  error?: string;
}

export interface StatsInput {
  incidents: Incident[];
  incidentsMeta: StatsDatasetMeta;
  cameras: Camera[];
  camerasMeta: StatsDatasetMeta;
  controls: SpeedControl[];
  controlsMeta: StatsDatasetMeta;
}

export interface TrafficStats {
  incidents: {
    meta: StatsDatasetMeta;
    total: number;
    byCategory: StatItem[];
    bySeverity: StatItem[];
    topRoads: StatItem[];
    byProvince: StatItem[];
    uniqueRoads: number;
    uniqueProvinces: number;
  };
  cameras: {
    meta: StatsDatasetMeta;
    total: number;
    byProvince: StatItem[];
    topRoads: StatItem[];
    uniqueRoads: number;
    uniqueProvinces: number;
  };
  controls: {
    meta: StatsDatasetMeta;
    total: number;
    fixed: number;
    section: number;
    byProvince: StatItem[];
    topRoads: StatItem[];
    uniqueRoads: number;
    uniqueProvinces: number;
  };
  curiosities: { id: string; title: string; value: string; detail: string; available: boolean }[];
}

const CATEGORY_LABELS: Record<string, string> = {
  accident: "Accidente",
  works: "Obras",
  congestion: "Congestión",
  closure: "Corte",
  weather: "Meteorología",
  restriction: "Restricción",
  obstruction: "Obstáculo",
  other: "Otro",
  unknown: "Sin dato",
};

const SEVERITY_LABELS: Record<string, string> = {
  critical: "Crítica",
  moderate: "Moderada",
  minor: "Leve",
  info: "Información",
  unknown: "Sin dato",
};

export function labelCategory(value: string | null | undefined): string {
  const key = (value ?? "").trim().toLowerCase() || "unknown";
  return CATEGORY_LABELS[key] ?? "Sin dato";
}

export function labelSeverity(value: string | null | undefined): string {
  const key = (value ?? "").trim().toLowerCase() || "unknown";
  return SEVERITY_LABELS[key] ?? "Sin dato";
}

export function pct(value: number, total: number): number {
  if (total <= 0) return 0;
  return (value / total) * 100;
}

function safeTop(items: StatItem[], n: number, meta: StatsDatasetMeta): { items: StatItem[]; complete: boolean } {
  return { items: topN(items, n), complete: meta.isComplete };
}

export function computeTrafficStats(input: StatsInput): TrafficStats {
  const incidents = dedupeById(input.incidents);
  const cameras = dedupeById(input.cameras);
  const controls = dedupeById(input.controls);

  const incidentsByCategory = distribution(incidents, (i) => labelCategory(i.category));
  const incidentsBySeverity = distribution(incidents, (i) => labelSeverity(i.severity));
  const incidentsByRoad = distribution(incidents, (i) => i.road);
  const incidentsByProvince = distribution(incidents, (i) => i.province);

  const camerasByProvince = distribution(cameras, (c) => c.province);
  const camerasByRoad = distribution(cameras, (c) => c.road);

  const controlsByProvince = distribution(controls, (c) => c.province);
  const controlsByRoad = distribution(controls, (c) => c.road);
  const fixed = countBy(controls, (c) => c.kind === "fixed");
  const section = countBy(controls, (c) => c.kind === "section");

  const curiosities: TrafficStats["curiosities"] = [];

  const topIncidentRoad = incidentsByRoad[0];
  curiosities.push({
    id: "road-incidents",
    title: "Carretera con más incidencias vigentes",
    value: topIncidentRoad ? topIncidentRoad.label : "Sin dato",
    detail: topIncidentRoad
      ? `${topIncidentRoad.value} incidencias vigentes (${pct(topIncidentRoad.value, incidents.length).toFixed(1)}% del total cargado).`
      : "No hay incidencias vigentes cargadas.",
    available: input.incidentsMeta.isComplete && incidents.length > 0 && !!topIncidentRoad,
  });

  const topCameraProvince = camerasByProvince[0];
  curiosities.push({
    id: "camera-province",
    title: "Provincia con más cámaras",
    value: topCameraProvince ? topCameraProvince.label : "Sin dato",
    detail: topCameraProvince
      ? `${topCameraProvince.value} cámaras (${pct(topCameraProvince.value, cameras.length).toFixed(1)}% del catálogo cargado).`
      : "No hay cámaras cargadas.",
    available: input.camerasMeta.isComplete && cameras.length > 0 && !!topCameraProvince,
  });

  const topControlProvince = controlsByProvince[0];
  curiosities.push({
    id: "control-province",
    title: "Provincia con más radares y tramos publicados",
    value: topControlProvince ? topControlProvince.label : "Sin dato",
    detail: topControlProvince
      ? `${topControlProvince.value} elementos publicados (${pct(topControlProvince.value, controls.length).toFixed(1)}% del catálogo cargado: radares fijos + tramos de velocidad media).`
      : "No hay radares ni tramos cargados.",
    available: input.controlsMeta.isComplete && controls.length > 0 && !!topControlProvince,
  });

  curiosities.push({
    id: "section-share",
    title: "Peso de los tramos de velocidad media",
    value: controls.length > 0 ? `${pct(section, controls.length).toFixed(1)}%` : "Sin dato",
    detail: controls.length > 0
      ? `${section} de ${controls.length} elementos publicados son tramos de velocidad media; ${fixed} son radares fijos.`
      : "No hay radares ni tramos cargados.",
    available: input.controlsMeta.isComplete && controls.length > 0,
  });

  const provincesCovered = new Set<string>();
  for (const c of cameras) { const v = (c.province ?? "").trim().toLowerCase(); if (v) provincesCovered.add(v); }
  for (const c of controls) { const v = (c.province ?? "").trim().toLowerCase(); if (v) provincesCovered.add(v); }
  const coverageComplete = input.camerasMeta.isComplete && input.controlsMeta.isComplete;
  curiosities.push({
    id: "coverage",
    title: "Provincias con vigilancia publicada",
    value: coverageComplete && provincesCovered.size > 0 ? String(provincesCovered.size) : "Sin dato",
    detail: coverageComplete && provincesCovered.size > 0
      ? `Provincias con al menos una cámara, radar fijo o tramo de velocidad media en el catálogo cargado.`
      : coverageComplete ? "No hay provincias identificadas en los catálogos cargados." : "Disponible cuando cámaras y radares/tramos estén cargados completos.",
    available: coverageComplete && provincesCovered.size > 0,
  });

  return {
    incidents: {
      meta: input.incidentsMeta,
      total: incidents.length,
      byCategory: incidentsByCategory,
      bySeverity: incidentsBySeverity,
      topRoads: incidentsByRoad,
      byProvince: incidentsByProvince,
      uniqueRoads: uniqueCount(incidents, (i) => i.road),
      uniqueProvinces: uniqueCount(incidents, (i) => i.province),
    },
    cameras: {
      meta: input.camerasMeta,
      total: cameras.length,
      byProvince: camerasByProvince,
      topRoads: camerasByRoad,
      uniqueRoads: uniqueCount(cameras, (c) => c.road),
      uniqueProvinces: uniqueCount(cameras, (c) => c.province),
    },
    controls: {
      meta: input.controlsMeta,
      total: controls.length,
      fixed,
      section,
      byProvince: controlsByProvince,
      topRoads: controlsByRoad,
      uniqueRoads: uniqueCount(controls, (c) => c.road),
      uniqueProvinces: uniqueCount(controls, (c) => c.province),
    },
    curiosities,
  };
}
