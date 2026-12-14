import { describe, expect, it } from "vitest";
import { canTriggerManually, MANUAL_TRIGGER_SOURCES, runCounters, runState, runStatusDetail, runStatusLabel } from "@/lib/runs";
import type { AdminRun } from "@/lib/api";

function run(overrides: Partial<AdminRun> = {}): AdminRun {
  return {
    id: "abc123",
    sourceKey: "dgt_incidents_v37",
    sourceName: "DGT incidents",
    trigger: "manual",
    startedAt: "2026-12-14T12:00:00.000Z",
    finishedAt: "2026-12-14T12:00:05.000Z",
    durationMs: 5000,
    status: "ok",
    recordsProcessed: 10,
    recordsInserted: 2,
    recordsUpdated: 8,
    error: null,
    ...overrides,
  };
}

describe("canTriggerManually", () => {
  it("allows exactly the three backend-supported sources", () => {
    expect(MANUAL_TRIGGER_SOURCES).toHaveLength(3);
    for (const key of ["dgt_incidents_v37", "dgt_cameras_v37", "dgt_radars_v1"]) {
      expect(canTriggerManually(key)).toBe(true);
    }
  });

  it("marks anything else as unavailable", () => {
    expect(canTriggerManually("dgt_future")).toBe(false);
    expect(canTriggerManually("")).toBe(false);
  });
});

describe("runState", () => {
  it("maps finished runs to ok/error and running to unknown", () => {
    expect(runState("ok")).toBe("ok");
    expect(runState("error")).toBe("error");
    // A running execution has no result yet: never presented as correct.
    expect(runState("running")).toBe("unknown");
  });

  it("labels results in Spanish and details running triggers", () => {
    expect(runStatusLabel("ok")).toBe("Correcta");
    expect(runStatusLabel("error")).toBe("Fallida");
    expect(runStatusLabel("running")).toBe("En curso");
    expect(runStatusDetail(run({ status: "running", trigger: "manual" }))).toBe("manual en curso");
    expect(runStatusDetail(run({ status: "ok" }))).toBeUndefined();
  });

  it("summarizes counters with placeholders for missing data", () => {
    expect(runCounters(run())).toBe("10 proc. · 2 ins. · 8 act.");
    expect(runCounters(run({ recordsProcessed: null, recordsInserted: null, recordsUpdated: null }))).toBe(
      "— proc. · — ins. · — act.",
    );
  });
});
