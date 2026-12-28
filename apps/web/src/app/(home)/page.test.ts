import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/dashboard/dashboard-view", () => ({
  DashboardView: (props: unknown) => props,
}));
vi.mock("@/lib/incidents", () => ({
  loadIncidents: vi.fn(),
  loadSourceStatusWarmup: vi.fn(),
}));
vi.mock("@/lib/cameras", () => ({
  loadCameras: vi.fn(),
}));
vi.mock("@/lib/speed-controls", () => ({
  loadAllSpeedControls: vi.fn(),
}));

import HomePage from "./page";
import { loadIncidents, loadSourceStatusWarmup } from "@/lib/incidents";
import { loadCameras } from "@/lib/cameras";
import { loadAllSpeedControls } from "@/lib/speed-controls";

const mLoadIncidents = vi.mocked(loadIncidents);
const mWarmup = vi.mocked(loadSourceStatusWarmup);
const mLoadCameras = vi.mocked(loadCameras);
const mLoadSpeedControls = vi.mocked(loadAllSpeedControls);

afterEach(() => vi.clearAllMocks());

function status(mode: "live" | "demo-fallback" = "live") {
  return { sources: [], mode, isDemoFallback: mode !== "live", apiError: mode !== "live" ? "down" : undefined } as never;
}
function incidentsResult(items: Array<{ severity: string }>, total = items.length, mode: "live" | "demo-fallback" = "live") {
  return {
    incidents: items.map((it, i) => ({ id: String(i), severity: it.severity })),
    total,
    limit: 50,
    offset: 0,
    mode,
    isDemoFallback: mode !== "live",
    isEmpty: items.length === 0,
    apiError: mode !== "live" ? "down" : undefined,
  } as never;
}
function camerasResult() { return { cameras: [], total: 0, limit: 4, offset: 0, mode: "live", isDemoFallback: false, isEmpty: true } as never; }
function controlsResult() { return { controls: [], total: 0, limit: 0, offset: 0, mode: "live", isDemoFallback: false, isEmpty: true, isPartial: false, isTruncated: false } as never; }

describe("HomePage severity fallback", () => {
  it("main incidents demo-fallback: no severity fallback calls, totals null", async () => {
    mWarmup.mockResolvedValue(status("live"));
    mLoadIncidents.mockResolvedValueOnce(incidentsResult([], 0, "demo-fallback"));
    mLoadSpeedControls.mockResolvedValue(controlsResult());
    mLoadCameras.mockResolvedValue(camerasResult());

    const el = await HomePage() as unknown as { props: { severityTotals: Record<string, unknown>; activeTotal: unknown } };
    expect(el.props.severityTotals).toEqual({ critical: null, moderate: null, minor: null, info: null, unknown: null });
    expect(el.props.activeTotal).toBeNull();
    // only the main incidents call
    expect(mLoadIncidents).toHaveBeenCalledTimes(1);
  });

  it("main incidents live and complete: local calc, no extra calls", async () => {
    mWarmup.mockResolvedValue(status("live"));
    mLoadIncidents.mockResolvedValueOnce(incidentsResult([
      { severity: "critical" }, { severity: "minor" }, { severity: "info" }, { severity: "unknown" }
    ], 4, "live"));
    mLoadSpeedControls.mockResolvedValue(controlsResult());
    mLoadCameras.mockResolvedValue(camerasResult());

    const el = await HomePage() as unknown as { props: { severityTotals: Record<string, unknown> } };
    expect(el.props.severityTotals).toEqual({ critical: 1, moderate: 0, minor: 1, info: 1, unknown: 1 });
    expect(mLoadIncidents).toHaveBeenCalledTimes(1);
  });

  it("main incidents live but incomplete + warmup ok: runs 5 fallback calls with retry true", async () => {
    mWarmup.mockResolvedValue(status("live"));
    mLoadIncidents.mockResolvedValueOnce(incidentsResult([{ severity: "critical" }], 100, "live")); // truncated
    mLoadSpeedControls.mockResolvedValue(controlsResult());
    mLoadCameras.mockResolvedValue(camerasResult());
    // 5 severity fallback calls
    mLoadIncidents.mockResolvedValueOnce({ incidents: [], total: 10, mode: "live" } as never); // critical
    mLoadIncidents.mockResolvedValueOnce({ incidents: [], total: 20, mode: "live" } as never); // moderate
    mLoadIncidents.mockResolvedValueOnce({ incidents: [], total: 30, mode: "live" } as never); // minor
    mLoadIncidents.mockResolvedValueOnce({ incidents: [], total: 5, mode: "live" } as never);  // info
    mLoadIncidents.mockResolvedValueOnce({ incidents: [], total: 2, mode: "live" } as never);  // unknown

    const el = await HomePage() as unknown as { props: { severityTotals: Record<string, unknown> } };
    expect(el.props.severityTotals).toEqual({ critical: 10, moderate: 20, minor: 30, info: 5, unknown: 2 });
    expect(mLoadIncidents).toHaveBeenCalledTimes(6);
    // fallback calls carry retryTransientTimeouts true
    for (const call of mLoadIncidents.mock.calls.slice(1)) {
      expect(call[1]).toEqual({ retryTransientTimeouts: true });
    }
  });

  it("main incidents live but incomplete + warmup failed: fallback calls with retry false", async () => {
    mWarmup.mockResolvedValue(status("demo-fallback"));
    mLoadIncidents.mockResolvedValueOnce(incidentsResult([{ severity: "critical" }], 100, "live")); // live but incomplete
    mLoadSpeedControls.mockResolvedValue(controlsResult());
    mLoadCameras.mockResolvedValue(camerasResult());
    mLoadIncidents.mockResolvedValueOnce({ incidents: [], total: 1, mode: "live" } as never);
    mLoadIncidents.mockResolvedValueOnce({ incidents: [], total: 2, mode: "live" } as never);
    mLoadIncidents.mockResolvedValueOnce({ incidents: [], total: 3, mode: "live" } as never);
    mLoadIncidents.mockResolvedValueOnce({ incidents: [], total: 4, mode: "live" } as never);
    mLoadIncidents.mockResolvedValueOnce({ incidents: [], total: 5, mode: "live" } as never);

    const el = await HomePage() as unknown as { props: { severityTotals: Record<string, unknown> } };
    expect(el.props.severityTotals).toEqual({ critical: 1, moderate: 2, minor: 3, info: 4, unknown: 5 });
    for (const call of mLoadIncidents.mock.calls.slice(1)) {
      expect(call[1]).toEqual({ retryTransientTimeouts: false });
    }
  });

  it("main demo-fallback keeps totals null (no fake zeros)", async () => {
    mWarmup.mockResolvedValue(status("demo-fallback"));
    mLoadIncidents.mockResolvedValueOnce(incidentsResult([], 0, "demo-fallback"));
    mLoadSpeedControls.mockResolvedValue(controlsResult());
    mLoadCameras.mockResolvedValue(camerasResult());

    const el = await HomePage() as unknown as { props: { severityTotals: Record<string, unknown>; activeTotal: unknown } };
    expect(el.props.severityTotals.critical).toBeNull();
    expect(el.props.severityTotals.moderate).toBeNull();
    expect(el.props.severityTotals.minor).toBeNull();
    expect(el.props.severityTotals.info).toBeNull();
    expect(el.props.severityTotals.unknown).toBeNull();
    expect(el.props.activeTotal).toBeNull();
  });

  it("cold start exposes waking state and does not render fallback records as current", async () => {
    mWarmup.mockResolvedValue({ sources: [], mode: "demo-fallback", isDemoFallback: true, apiError: "timeout", transient: true, timedOut: true } as never);
    mLoadIncidents.mockResolvedValueOnce({
      incidents: [{ id: "stale-incident", severity: "critical" }],
      total: 1,
      limit: 1,
      offset: 0,
      mode: "demo-fallback",
      isDemoFallback: true,
      isEmpty: false,
      apiError: "timeout",
      transient: true,
      timedOut: true,
    } as never);
    mLoadCameras.mockResolvedValueOnce({
      cameras: [{ id: "stale-camera" }],
      total: 1,
      limit: 1,
      offset: 0,
      mode: "demo-fallback",
      isDemoFallback: true,
      isEmpty: false,
      apiError: "timeout",
      transient: true,
      timedOut: true,
    } as never);
    mLoadSpeedControls.mockResolvedValueOnce({
      controls: [{ id: "stale-control" }],
      total: 1,
      limit: 1,
      offset: 0,
      mode: "demo-fallback",
      isDemoFallback: true,
      isEmpty: false,
      isPartial: false,
      isTruncated: false,
      apiError: "timeout",
      transient: true,
      timedOut: true,
    } as never);

    const el = await HomePage() as unknown as { props: Record<string, unknown> };
    expect(el.props.waking).toBe(true);
    expect(el.props.incidents).toEqual([]);
    expect(el.props.total).toBe(0);
    expect(el.props.activeTotal).toBeNull();
    expect(el.props.cameras).toEqual([]);
    expect(el.props.camerasTotal).toBeNull();
    expect(el.props.controls).toEqual([]);
    expect(el.props.controlsTotal).toBe(0);
  });
});
