import { describe, expect, it } from "vitest";
import { apiState, mongoState, sourceState, stateLabel, type AdminSource } from "@/lib/status";

function source(overrides: Partial<AdminSource>): AdminSource {
  return {
    sourceKey: "dgt_incidents_v37",
    name: "DGT incidents",
    enabled: true,
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastError: null,
    lastRecordCount: null,
    lastDurationMs: null,
    lastRunStatus: null,
    freshness: "unavailable",
    ...overrides,
  };
}

describe("stateLabel", () => {
  it("labels every state in Spanish, never color-only", () => {
    expect(stateLabel("ok")).toBe("Correcto");
    expect(stateLabel("degraded")).toBe("Degradado");
    expect(stateLabel("unknown")).toBe("Desconocido");
    expect(stateLabel("error")).toBe("Error");
  });
});

describe("apiState", () => {
  it("only accepts an explicit ok", () => {
    expect(apiState("ok")).toBe("ok");
    expect(apiState("degraded")).toBe("error");
    expect(apiState(null)).toBe("error");
    expect(apiState(undefined)).toBe("error");
  });
});

describe("mongoState", () => {
  it("maps a live MongoDB ping to ok and a failed one to error", () => {
    expect(mongoState({ backend: "mongodb", connected: true, latencyMs: 12 })).toBe("ok");
    expect(mongoState({ backend: "mongodb", connected: false, latencyMs: null })).toBe("error");
  });

  it("never presents the memory fallback as a healthy database", () => {
    expect(mongoState({ backend: "memory", connected: false, latencyMs: null })).toBe("unknown");
    expect(mongoState(null)).toBe("unknown");
  });
});

describe("sourceState", () => {
  it("marks fresh successful sources as ok", () => {
    expect(sourceState(source({ freshness: "live", lastRunStatus: "ok" }))).toBe("ok");
  });

  it("marks fresh data with a failed last run as degraded, not ok", () => {
    expect(sourceState(source({ freshness: "live", lastRunStatus: "error" }))).toBe("degraded");
  });

  it("marks stale data as degraded, or error when the last run also failed", () => {
    expect(sourceState(source({ freshness: "stale", lastRunStatus: "ok" }))).toBe("degraded");
    expect(sourceState(source({ freshness: "stale", lastRunStatus: "error" }))).toBe("error");
  });

  it("marks never-ingested sources as unknown, never ok", () => {
    expect(sourceState(source({ freshness: "unavailable" }))).toBe("unknown");
    expect(sourceState(null)).toBe("unknown");
  });
});
