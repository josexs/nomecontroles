export type Severity = "critical" | "moderate" | "minor" | "info";
export type IncidentStatus = "active" | "cleared" | "scheduled";
export type SourceKind = "demo" | "official" | "community";
export type FreshnessState = "demo" | "live" | "stale" | "unavailable";

export interface DataSource {
  name: string;
  kind: SourceKind;
  note?: string;
}

export type IncidentCategory =
  | "accident"
  | "works"
  | "congestion"
  | "closure"
  | "weather"
  | "restriction"
  | "obstruction"
  | "other"
  | "unknown";

export interface GeoJSONGeometry {
  type: "Point" | "LineString";
  coordinates: number[] | number[][];
}

export interface Incident {
  id: string;
  road: string;
  title: string;
  description: string;
  location: string;
  province: string;
  municipality?: string;
  autonomousCommunity?: string;
  direction?: string;
  severity: Severity | "unknown";
  status: IncidentStatus | "unknown";
  category: IncidentCategory;
  reportedAt: string | null;
  updatedAt: string | null;
  startAt?: string | null;
  endAt?: string | null;
  geometry?: GeoJSONGeometry | null;
  laneInfo?: string | null;
  source: DataSource;
  freshness: FreshnessState;
  observedAt?: string | null;
}

export interface Camera {
  id: string;
  name: string;
  road: string;
  province: string;
  region: string;
  km?: string;
  /** Raw kilometer point from the source (display uses `km`). */
  kilometerPoint?: number | null;
  /** Source timestamp (display uses `updatedAt`). */
  lastUpdateAt?: string | null;
  /** Last observation by Nomecontroles (freshness basis). */
  observedAt?: string | null;
  direction?: string;
  status: "available" | "unavailable" | "unknown";
  geometry?: GeoJSONGeometry | null;
  updatedAt: string;
  source: DataSource;
  freshness: FreshnessState;
  /** Direct DGT image URL (hotlink; the browser fetches it from DGT). Absent when the feed provides none. */
  imageUrl?: string | null;
  /** Placeholder visual id (demo fixtures only). Live cameras have none. */
  demoVariant?: "mountain" | "coast" | "urban" | "highway" | "interchange";
}

export interface Radar {
  id: string;
  road: string;
  name: string;
  location: string;
  province: string;
  type: "fixed" | "section";
  speedLimitKmh?: number;
  source: DataSource;
  freshness: FreshnessState;
  publishedAt: string;
}

export interface Metric {
  id: string;
  label: string;
  value: string;
  detail: string;
  tone: "neutral" | "critical" | "success" | "info" | "brand";
}

export interface RouteSuggestion {
  id: string;
  origin: string;
  destination: string;
  distanceKm: number;
  typicalDurationMin: number;
  status: "clear" | "delays" | "disrupted";
  summary: string;
  incidents: string[];
  source: DataSource;
  freshness: FreshnessState;
}
