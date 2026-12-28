import { describe, expect, it } from "vitest";
import { canPresentSourceDataAsCurrent, describeSourceFreshness, overallFreshness, sourceFreshnessDetail } from "./freshness";
import type { SourceStatus } from "./api";

function src(freshness: SourceStatus["freshness"], lastSuccessAt: string | null = "2026-12-17T10:00:00Z"): SourceStatus {
  return {
    sourceKey: "dgt_incidents_v37",
    name: "DGT",
    kind: "official",
    url: "x",
    enabled: true,
    lastAttemptAt: lastSuccessAt,
    lastSuccessAt,
    lastErrorAt: null,
    lastError: null,
    lastRecordCount: 1,
    lastDurationMs: 1,
    lastRunStatus: "ok",
    freshness,
    staleAfterSeconds: 1200,
  };
}

describe("describeSourceFreshness", () => {
  it("maps live", () => {
    expect(describeSourceFreshness("live")).toMatchObject({ label: "Actualizada", tone: "success", isLive: true });
  });
  it("maps stale as desactualizada", () => {
    expect(describeSourceFreshness("stale")).toMatchObject({ label: "Desactualizada", tone: "warning", isStale: true });
  });
  it("maps unavailable/unknown", () => {
    expect(describeSourceFreshness("unavailable")).toMatchObject({ label: "No disponible", isUnavailable: true });
    expect(describeSourceFreshness(undefined)).toMatchObject({ label: "No disponible", isUnavailable: true });
  });
});

describe("sourceFreshnessDetail", () => {
  it("uses lastSuccessAt for stale, never invents update", () => {
    const d = sourceFreshnessDetail(src("stale", "2026-12-17T09:03:17.102Z"));
    expect(d).toContain("Puede estar desactualizada");
    expect(d).toContain("Última lectura correcta");
    expect(d).not.toContain("lastAttemptAt");
  });
  it("does not claim updated when unavailable", () => {
    const d = sourceFreshnessDetail(src("unavailable", null));
    expect(d).toContain("No se confirma una lectura correcta reciente");
  });
});

describe("overallFreshness", () => {
  it("returns mixed when some sources stale (does not hide stale)", () => {
    expect(overallFreshness([src("live"), src("stale"), src("live")])).toBe("mixed");
  });
  it("returns live only when all live", () => {
    expect(overallFreshness([src("live"), src("live")])).toBe("live");
  });
  it("returns stale when none live and some stale", () => {
    expect(overallFreshness([src("stale"), src("unavailable")])).toBe("stale");
  });
});

describe("canPresentSourceDataAsCurrent", () => {
  it("allows only live source data outside backend wake-up", () => {
    expect(canPresentSourceDataAsCurrent("live", src("live"), false)).toBe(true);
    expect(canPresentSourceDataAsCurrent("live", src("stale"), false)).toBe(false);
    expect(canPresentSourceDataAsCurrent("live", src("live"), true)).toBe(false);
    expect(canPresentSourceDataAsCurrent("live", undefined, false)).toBe(false);
  });
});
