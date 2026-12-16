import type { AdminRun } from "@/lib/api";
import type { HealthState } from "@/lib/status";

/**
 * Sources that support safe manual execution. Mirrors the backend
 * allowlist (`POST /api/v1/admin/ingest/{source_key}`); the backend is
 * authoritative — this only decides whether the button is offered.
 */
export const MANUAL_TRIGGER_SOURCES: readonly string[] = [
  "dgt_incidents_v37",
  "dgt_cameras_v37",
  "dgt_radars_v1",
];

export function canTriggerManually(sourceKey: string): boolean {
  return MANUAL_TRIGGER_SOURCES.includes(sourceKey);
}

/** A running execution has no result yet: unknown, never presented as ok. */
export function runState(status: AdminRun["status"]): HealthState {
  if (status === "ok") return "ok";
  if (status === "error") return "error";
  return "unknown";
}

export function runStatusLabel(status: AdminRun["status"]): string {
  if (status === "ok") return "Correcta";
  if (status === "error") return "Fallida";
  return "En curso";
}

export function runStatusDetail(run: Pick<AdminRun, "status" | "trigger">): string | undefined {
  if (run.status === "running") return run.trigger === "manual" ? "manual en curso" : "en curso";
  return undefined;
}

/** Compact one-line summary of counters; nulls render as "—". */
export function runCounters(run: Pick<AdminRun, "recordsProcessed" | "recordsInserted" | "recordsUpdated">): string {
  const fmt = (v: number | null) => (v == null ? "—" : String(v));
  return `${fmt(run.recordsProcessed)} proc. · ${fmt(run.recordsInserted)} ins. · ${fmt(run.recordsUpdated)} act.`;
}
