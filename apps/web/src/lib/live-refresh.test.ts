import { describe, expect, it, vi } from "vitest";

import {
  latestSourceSuccessAt,
  runRefreshCycle,
  type CycleDeps,
  type CyclePatch,
  type RefreshKnown,
} from "./live-refresh";

describe("latestSourceSuccessAt", () => {
  it("returns the actual newest successful source timestamp, or null without one", () => {
    expect(latestSourceSuccessAt(sources("2026-12-28T01:00:00Z", "2026-12-28T02:00:00Z"))).toBe("2026-12-28T02:00:00Z");
    expect(latestSourceSuccessAt(sources(null, null))).toBeNull();
    expect(latestSourceSuccessAt([
      ...sources("2026-12-28T01:00:00Z", "2026-12-28T02:00:00Z"),
      { sourceKey: "route-provider", lastSuccessAt: "2026-12-28T03:00:00Z" } as never,
    ], ["dgt_incidents_v37", "dgt_cameras_v37"])).toBe("2026-12-28T02:00:00Z");
  });
});

function sources(inc: string | null, cam: string | null) {
  const mk = (key: string, lastSuccessAt: string | null) =>
    ({
      sourceKey: key,
      name: key,
      kind: "official",
      url: "https://example.test",
      enabled: true,
      lastAttemptAt: lastSuccessAt,
      lastSuccessAt,
      lastErrorAt: null,
      lastError: null,
      lastRecordCount: 1,
      lastDurationMs: 1,
      lastRunStatus: "ok",
      freshness: "live",
      staleAfterSeconds: 300,
    }) as never;
  return [mk("dgt_incidents_v37", inc), mk("dgt_cameras_v37", cam)];
}

function liveIncidents() {
  return {
    incidents: [{ id: "i1" }],
    total: 1,
    limit: 1,
    offset: 0,
    mode: "live",
    isTruncated: false,
  } as never;
}

function liveCameras() {
  return {
    cameras: [{ id: "c1" }],
    total: 1,
    limit: 1,
    offset: 0,
    mode: "live",
    isTruncated: false,
  } as never;
}

function makeDeps(over: Partial<CycleDeps> = {}) {
  const patches: CyclePatch[] = [];
  let acquired = false;
  let released = 0;
  const known: RefreshKnown = { incidents: "t0", cameras: "t0" };
  const deps: CycleDeps = {
    signal: new AbortController().signal,
    isAlive: () => true,
    tryAcquire: () => {
      if (acquired) return false;
      acquired = true;
      return true;
    },
    release: () => {
      acquired = false;
      released += 1;
    },
    known,
    getStatus: () => Promise.resolve({ sources: sources("t0", "t0"), mode: "live" as const }),
    loadIncidents: () => Promise.resolve(liveIncidents()),
    loadCameras: () => Promise.resolve(liveCameras()),
    onPatch: (p) => patches.push(p),
    ...over,
  };
  return { deps, patches, known, state: () => ({ released }) };
}

describe("runRefreshCycle", () => {
  it("reloads nothing when lastSuccessAt did not move", async () => {
    const loadIncidents = vi.fn();
    const loadCameras = vi.fn();
    const { deps, patches } = makeDeps({ loadIncidents, loadCameras });
    const res = await runRefreshCycle(deps);
    expect(res).toEqual({ completed: true, aborted: false, skipped: false });
    expect(loadIncidents).not.toHaveBeenCalled();
    expect(loadCameras).not.toHaveBeenCalled();
    expect(patches).toHaveLength(1);
  });

  it("reloads only the source that changed and records the new marker", async () => {
    const loadCameras = vi.fn();
    const { deps, patches, known } = makeDeps({
      getStatus: () => Promise.resolve({ sources: sources("t1", "t0"), mode: "live" as const }),
      loadCameras,
    });
    const res = await runRefreshCycle(deps);
    expect(res.completed).toBe(true);
    expect(loadCameras).not.toHaveBeenCalled();
    expect(known.incidents).toBe("t1");
    expect(known.cameras).toBe("t0");
    expect(patches[0].incidents).toHaveLength(1);
    expect(patches[0].cameras).toBeUndefined();
  });

  it("second cycle with no new data reloads nothing (steady state)", async () => {
    const loadIncidents = vi.fn().mockResolvedValue(liveIncidents());
    const { deps } = makeDeps({
      getStatus: () => Promise.resolve({ sources: sources("t1", "t0"), mode: "live" as const }),
      loadIncidents,
    });
    await runRefreshCycle(deps);
    loadIncidents.mockClear();
    const res = await runRefreshCycle(deps);
    expect(res.completed).toBe(true);
    expect(loadIncidents).not.toHaveBeenCalled();
  });

  it("aborted /status produces no patch, no fallback, no known update", async () => {
    const loadIncidents = vi.fn();
    const { deps, patches, known } = makeDeps({
      getStatus: () =>
        Promise.reject(new DOMException("The operation was aborted.", "AbortError")),
      loadIncidents,
    });
    const res = await runRefreshCycle(deps);
    expect(res).toEqual({ completed: false, aborted: true, skipped: false });
    expect(loadIncidents).not.toHaveBeenCalled();
    expect(patches).toEqual([]);
    expect(known).toEqual({ incidents: "t0", cameras: "t0" });
  });

  it("aborted page load produces no patch and no fallback", async () => {
    const { deps, patches, known } = makeDeps({
      getStatus: () => Promise.resolve({ sources: sources("t9", "t9"), mode: "live" as const }),
      loadIncidents: () => Promise.reject(new DOMException("The operation was aborted.", "AbortError")),
      loadCameras: () => Promise.resolve(liveCameras()),
    });
    const res = await runRefreshCycle(deps);
    expect(res.aborted).toBe(true);
    expect(patches).toEqual([]);
    expect(known).toEqual({ incidents: "t0", cameras: "t0" });
  });

  it("pre-aborted signal returns immediately without touching loaders", async () => {
    const getStatus = vi.fn();
    const { deps, patches } = makeDeps({
      signal: AbortSignal.abort(),
      getStatus,
    });
    const res = await runRefreshCycle(deps);
    expect(res).toEqual({ completed: false, aborted: true, skipped: false });
    expect(getStatus).not.toHaveBeenCalled();
    expect(patches).toEqual([]);
  });

  it("no patch after unmount even when loads resolve", async () => {
    let alive = true;
    const { deps, patches } = makeDeps({
      isAlive: () => alive,
      getStatus: () => Promise.resolve({ sources: sources("t2", "t2"), mode: "live" as const }),
      loadIncidents: () => {
        alive = false; // unmounted mid-flight
        return Promise.resolve(liveIncidents());
      },
    });
    const res = await runRefreshCycle(deps);
    expect(res.completed).toBe(false);
    expect(patches).toEqual([]);
  });

  it("skips overlapping cycles via tryAcquire", async () => {
    const getStatus = vi.fn();
    const { deps, patches, state } = makeDeps({
      tryAcquire: () => false,
      getStatus,
    });
    const res = await runRefreshCycle(deps);
    expect(res).toEqual({ completed: false, aborted: false, skipped: true });
    expect(getStatus).not.toHaveBeenCalled();
    expect(patches).toEqual([]);
    // Nothing was acquired, so there is nothing to release.
    expect(state().released).toBe(0);
  });

  it("recovers normally after an aborted cycle", async () => {
    const ctrl = new AbortController();
    const loadIncidents = vi.fn().mockResolvedValue(liveIncidents());
    const status = () => Promise.resolve({ sources: sources("t5", "t0"), mode: "live" as const });
    const first = makeDeps({ signal: ctrl.signal, getStatus: status, loadIncidents });
    ctrl.abort();
    expect(await runRefreshCycle(first.deps)).toMatchObject({ aborted: true });
    expect(first.patches).toEqual([]);

    const second = makeDeps({ getStatus: status, loadIncidents });
    const res = await runRefreshCycle(second.deps);
    expect(res.completed).toBe(true);
    expect(second.patches).toHaveLength(1);
    expect(second.known.incidents).toBe("t5");
  });

  it("outage status keeps last good data with an explicit error", async () => {
    const loadIncidents = vi.fn();
    const { deps, patches } = makeDeps({
      getStatus: () => Promise.resolve({ sources: [], mode: "demo-fallback" as const, error: "down" }),
      loadIncidents,
    });
    const res = await runRefreshCycle(deps);
    expect(res.completed).toBe(true);
    expect(loadIncidents).not.toHaveBeenCalled();
    expect(patches[0].statusError).toBe("down");
    expect(patches[0].incidents).toBeUndefined();
  });

  it("genuine loader failure keeps last good data and reports without fallback", async () => {
    const { deps, patches, known } = makeDeps({
      getStatus: () => Promise.resolve({ sources: sources("t3", "t0"), mode: "live" as const }),
      loadIncidents: () =>
        Promise.resolve({ incidents: [], total: 0, limit: 100, offset: 0, mode: "demo-fallback", apiError: "boom", isTruncated: true } as never),
    });
    const res = await runRefreshCycle(deps);
    expect(res.completed).toBe(true);
    expect(known.incidents).toBe("t0");
    expect(patches[0].error).toBe("boom");
    expect(patches[0].incidents).toBeUndefined();
  });
});
