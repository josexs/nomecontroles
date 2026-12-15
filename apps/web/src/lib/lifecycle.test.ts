import { describe, expect, it } from "vitest";
import { formatLifecycle } from "@/lib/utils";
import { incidentMarkerPresentation } from "@/lib/map-data";
import type { Incident } from "@/types/traffic";

function incident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: "dgt:1",
    road: "A-6",
    title: "Obras",
    description: "",
    location: "A-6 km 10",
    province: "Madrid",
    severity: "minor",
    status: "active",
    category: "works",
    reportedAt: null,
    updatedAt: null,
    source: { name: "DGT", kind: "official" },
    freshness: "live",
    observedAt: "2026-12-14T09:29:30Z",
    ...overrides,
  };
}

describe("formatLifecycle", () => {
  it("labels the four states in Spanish", () => {
    expect(formatLifecycle("current")).toBe("Vigente");
    expect(formatLifecycle("unseen")).toBe("No observada");
    expect(formatLifecycle("resolved")).toBe("Resuelta");
    expect(formatLifecycle("historic")).toBe("Histórica");
  });

  it("passes unknown values through", () => {
    expect(formatLifecycle("whatever")).toBe("whatever");
  });
});

describe("incidentMarkerPresentation", () => {
  it("renders current fully opaque with the severity color", () => {
    expect(incidentMarkerPresentation(incident({ lifecycle: "current" }))).toEqual({
      color: "#F59E0B",
      opacity: 1,
    });
  });

  it("keeps unseen visible but dimmed with the severity color", () => {
    const p = incidentMarkerPresentation(incident({ lifecycle: "unseen" }));
    expect(p).toEqual({ color: "#F59E0B", opacity: 0.45 });
  });

  it("differentiates resolved with neutral gray", () => {
    expect(incidentMarkerPresentation(incident({ lifecycle: "resolved" }))).toEqual({
      color: "#9CA3AF",
      opacity: 0.7,
    });
  });

  it("keeps historic accessible but most discreet", () => {
    expect(incidentMarkerPresentation(incident({ lifecycle: "historic" }))).toEqual({
      color: "#9CA3AF",
      opacity: 0.35,
    });
  });

  it("falls back to the freshness rule without lifecycle (old payloads, demo)", () => {
    expect(incidentMarkerPresentation(incident({ lifecycle: undefined, freshness: "live" })).opacity).toBe(1);
    expect(incidentMarkerPresentation(incident({ lifecycle: undefined, freshness: "stale" })).opacity).toBe(0.45);
    expect(incidentMarkerPresentation(incident({ lifecycle: undefined, freshness: "demo" })).opacity).toBe(1);
  });

  it("never hides unseen records", () => {
    for (const lifecycle of ["current", "unseen", "resolved", "historic"] as const) {
      expect(incidentMarkerPresentation(incident({ lifecycle })).opacity).toBeGreaterThan(0);
    }
  });
});
