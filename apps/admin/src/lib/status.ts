export type HealthState = "ok" | "degraded" | "unknown" | "error";

export interface AdminSource {
  sourceKey: string;
  name: string;
  enabled: boolean;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  lastRecordCount: number | null;
  lastDurationMs: number | null;
  lastRunStatus: "ok" | "error" | null;
  freshness: "live" | "stale" | "unavailable" | "demo" | string;
}

export interface AdminOverview {
  api: { status: string; service: string; time: string };
  mongo: { backend: "mongodb" | "memory" | string; connected: boolean; latencyMs: number | null };
  sources: AdminSource[];
  counts: { incidents: number; cameras: number; speedControls: number };
}

const STATE_LABEL: Record<HealthState, string> = {
  ok: "Correcto",
  degraded: "Degradado",
  unknown: "Desconocido",
  error: "Error",
};

export function stateLabel(state: HealthState): string {
  return STATE_LABEL[state];
}

/** API state: only an explicit "ok" counts as correct. */
export function apiState(status: string | null | undefined): HealthState {
  return status === "ok" ? "ok" : "error";
}

/**
 * MongoDB state. A `memory` backend is labeled unknown, never correct: the
 * panel must not present "no database configured" as a healthy MongoDB.
 */
export function mongoState(mongo: AdminOverview["mongo"] | null | undefined): HealthState {
  if (!mongo) return "unknown";
  if (mongo.backend === "mongodb") return mongo.connected ? "ok" : "error";
  return "unknown";
}

/**
 * Source state from freshness + last run result:
 * - live data: correct, unless the last cycle failed (degraded).
 * - stale data: degraded, or error when the last cycle also failed.
 * - never observed: unknown, never correct.
 */
export function sourceState(source: AdminSource | null | undefined): HealthState {
  if (!source) return "unknown";
  if (source.freshness === "live") return source.lastRunStatus === "error" ? "degraded" : "ok";
  if (source.freshness === "stale") return source.lastRunStatus === "error" ? "error" : "degraded";
  return "unknown";
}
