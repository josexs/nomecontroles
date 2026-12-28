/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DashboardView } from "./dashboard-view";
import type { Incident } from "@/types/traffic";
import type { SourceStatus } from "@/lib/api";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={typeof href === "string" ? href : "#"} {...rest}>{children}</a>
  ),
}));
vi.mock("@/features/dashboard/home-hero-map-client", () => ({
  HomeHeroMapClient: () => <div data-testid="hero-map" />,
}));
vi.mock("@/components/system/backend-recovery", () => ({
  BackendRecovery: () => <div data-testid="backend-recovery" />,
}));

function source(freshness: SourceStatus["freshness"]): SourceStatus {
  return {
    sourceKey: "dgt_incidents_v37",
    name: "DGT",
    kind: "official",
    url: "https://example.test",
    enabled: true,
    lastAttemptAt: "2026-05-23T09:58:00Z",
    lastSuccessAt: "2026-05-23T09:58:00Z",
    lastErrorAt: null,
    lastError: null,
    lastRecordCount: 1684,
    lastDurationMs: 1000,
    lastRunStatus: "ok",
    freshness,
    staleAfterSeconds: 1200,
  };
}

const staleIncident = {
  id: "dgt:old",
  road: "A-6",
  title: "Obras / mantenimiento: roadworks",
  description: "Causa: roadworks",
  location: "A-6 km 9.826",
  province: "Madrid",
  severity: "moderate",
  status: "active",
  category: "works",
  reportedAt: null,
  updatedAt: "2026-05-23T09:58:00Z",
  source: { name: "DGT", kind: "official" },
  freshness: "stale",
  observedAt: "2026-05-23T09:58:00Z",
} as Incident;

function renderDashboard(freshness: SourceStatus["freshness"], incidents: Incident[] = [staleIncident]) {
  return render(
    <DashboardView
      incidents={incidents}
      total={1684}
      activeTotal={1684}
      severityTotals={{ critical: 0, moderate: 1684, minor: 0, info: 0, unknown: 0 }}
      mode="live"
      sourceStatus={[source(freshness)]}
      isEmpty={false}
      controls={[]}
      controlsTotal={723}
      controlsMode="live"
      controlsPartial={false}
      cameras={[]}
      camerasTotal={1996}
      camerasMode="live"
    />,
  );
}

describe("DashboardView stale cold-start data", () => {
  it("does not present stale persisted incidents as current or expose raw DGT jargon", () => {
    renderDashboard("stale");
    expect(screen.getByText("Actualizando incidencias")).toBeInTheDocument();
    expect(screen.getByText(/Última lectura correcta:/)).toBeInTheDocument();
    expect(screen.queryByText(/roadworks/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Obras / mantenimiento")).not.toBeInTheDocument();
    expect(screen.queryByText("1684 en catálogo")).not.toBeInTheDocument();
  });

  it("renders humanized incidents when the source is fresh", () => {
    renderDashboard("live");
    expect(screen.queryByText(/roadworks/i)).not.toBeInTheDocument();
    expect(screen.getByText("Obras / mantenimiento")).toBeInTheDocument();
    expect(screen.getByText(/km 9,8/)).toBeInTheDocument();
  });
});
