export type Severity = "critical" | "moderate" | "minor" | "info";
export type IncidentStatus = "active" | "cleared" | "scheduled";
export type SourceKind = "demo" | "official" | "community";
export type FreshnessState = "demo" | "live" | "stale" | "unavailable";

/** Operational lifecycle derived by the API on read (never persisted as state). */
export type LifecycleState = "current" | "unseen" | "resolved";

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
  /** First observation by Nomecontroles. Absent on records stored before tracking (never backfilled). */
  firstSeenAt?: string | null;
  /** Explicit resolution only; absence of resolvedAt never means "not finished". */
  resolvedAt?: string | null;
  /** Last ingestion run that observed this incident (traceability; not rendered publicly). */
  lastRunId?: string | null;
  /** Lifecycle derived by the API on read. Absent on demo fixtures and old clients. */
  lifecycle?: LifecycleState;
}

export interface Camera {
  id: string;
  /** DGT/source identifier (preferred stable key for favorites/links). */
  sourceId?: string;
  name: string;
  road: string;
  roadDestination?: string | null;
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
  /** Remote availability check (monitoring). Not capture freshness, not browser load. */
  imageAvailability?: {
    status: "available" | "unavailable" | "unknown" | "stale_check";
    checkedAt?: string | null;
    checkMethod?: "head" | "range_get" | null;
    httpStatus?: number | null;
    latencyMs?: number | null;
    contentType?: string | null;
    errorCode?: string | null;
  } | null;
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

export type SpeedControlKind = "fixed" | "section";

/**
 * Officially published speed-control location (DGT radars catalogue).
 * `fixed` = published cinemometer cabin (not proof of an installed/active
 * radar); `section` = average-speed controlled stretch. The source feed
 * provides no speed limits, so `speedLimitKmh` is always null — clients must
 * never invent one.
 */
export interface SpeedControl {
  id: string;
  sourceId?: string;
  kind: SpeedControlKind;
  name: string;
  road: string;
  kilometerPoint?: number | null;
  kilometerPointEnd?: number | null;
  province: string | null;
  provinceIne?: string | null;
  direction?: string | null;
  /** Always null: the DGT feed publishes no speed limits. */
  speedLimitKmh?: number | null;
  geometry?: GeoJSONGeometry | null;
  source: DataSource;
  freshness: FreshnessState;
  observedAt?: string | null;
  /** DGT publication timestamp of the fetched catalogue snapshot (may be old). */
  feedPublicationTime?: string | null;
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
