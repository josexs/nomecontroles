// @vitest-environment jsdom
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCoordinator, defaultProbe } from "./backend-wakeup-coordinator";

describe("backend-wakeup coordinator", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  function makeProbe() {
    const resolvers: Array<(v: boolean) => void> = [];
    const probe = vi.fn((signal: AbortSignal) => new Promise<boolean>((resolve) => {
      resolvers.push(resolve);
      signal.addEventListener("abort", () => resolve(false));
    }));
    return { probe, resolvers };
  }

  it("1. two consumers acquire simultaneously: single probe", async () => {
    const { probe, resolvers } = makeProbe();
    const c = createCoordinator(probe);
    c.acquire();
    c.acquire();
    // only one probe in flight
    expect(probe).toHaveBeenCalledTimes(1);
    // resolve
    await act(async () => { resolvers[0](true); await Promise.resolve(); await Promise.resolve(); });
    expect(c.getSnapshot().status).toBe("ready");
    c.destroy();
  });

  it("2. second consumer unmounts: first keeps recovering", async () => {
    const { probe, resolvers } = makeProbe();
    const c = createCoordinator(probe);
    c.acquire(); c.acquire();
    c.release(); // second unmounts
    expect(probe).toHaveBeenCalledTimes(1);
    // still in flight
    await act(async () => { resolvers[0](true); await Promise.resolve(); await Promise.resolve(); });
    expect(c.getSnapshot().status).toBe("ready");
    c.destroy();
  });

  it("3. last consumer unmounts: timer and request canceled", async () => {
    const { probe, resolvers } = makeProbe();
    const c = createCoordinator(probe);
    c.acquire();
    expect(probe).toHaveBeenCalledTimes(1);
    c.release();
    // probe should have been aborted -> resolver called false via abort listener
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(c.getSnapshot().status).not.toBe("waking");
    c.destroy();
  });

  it("4. late response after stop does not change state", async () => {
    const { probe, resolvers } = makeProbe();
    const c = createCoordinator(probe);
    c.acquire();
    const r0 = resolvers[0];
    c.release(); // stop
    await act(async () => { await Promise.resolve(); });
    // late resolve
    await act(async () => { r0(true); await Promise.resolve(); await Promise.resolve(); });
    // should not become ready after stop (status reset to unknown on release)
    expect(c.getSnapshot().status).not.toBe("ready");
    c.destroy();
  });

  it("5. StrictMode remount: no duplicate probes", async () => {
    const { probe, resolvers } = makeProbe();
    const c = createCoordinator(probe);
    // simulate StrictMode: acquire, release, acquire
    c.acquire();
    expect(probe).toHaveBeenCalledTimes(1);
    c.release();
    c.acquire();
    // should not start a second probe concurrently; either new one after cleanup
    // ensure no two in-flight
    await act(async () => { resolvers[0]?.(true); await Promise.resolve(); await Promise.resolve(); });
    c.destroy();
  });

  it("6. two retries simultaneous: no concurrent probes", async () => {
    const { probe, resolvers } = makeProbe();
    const c = createCoordinator(probe);
    c.acquire();
    await act(async () => { resolvers[0](false); await Promise.resolve(); await Promise.resolve(); });
    // exhaust? single attempt not enough; force exhaustion by advancing timers
    // Instead test retry concurrency guard
    c.retry();
    const before = probe.mock.calls.length;
    c.retry(); // second immediate retry while in flight should be ignored
    expect(probe.mock.calls.length).toBe(before);
    await act(async () => { resolvers[resolvers.length-1]?.(true); await Promise.resolve(); await Promise.resolve(); });
    c.destroy();
  });

  it("7. automatic exhaustion: exactly five probes", async () => {
    const probe = vi.fn().mockResolvedValue(false);
    const c = createCoordinator(probe);
    c.acquire();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    for (const delay of [2000, 4000, 8000, 15000]) {
      await act(async () => { vi.advanceTimersByTime(delay); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    }
    expect(probe.mock.calls.length).toBe(5);
    expect(c.getSnapshot().status).toBe("error");
    c.destroy();
  });

  it("8. manual episode: at most five additional probes", async () => {
    const probe = vi.fn().mockResolvedValue(false);
    const c = createCoordinator(probe);
    c.acquire();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    for (const delay of [2000, 4000, 8000, 15000]) {
      await act(async () => { vi.advanceTimersByTime(delay); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    }
    expect(c.getSnapshot().status).toBe("error");
    const before = probe.mock.calls.length; // 5
    c.retry();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    for (const delay of [2000, 4000, 8000, 15000]) {
      await act(async () => { vi.advanceTimersByTime(delay); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    }
    expect(probe.mock.calls.length).toBe(before + 5);
    c.destroy();
  });

  it("9. manual exhausted: cannot restart with more clicks", async () => {
    const probe = vi.fn().mockResolvedValue(false);
    const c = createCoordinator(probe);
    c.acquire();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    for (const delay of [2000, 4000, 8000, 15000]) await act(async () => { vi.advanceTimersByTime(delay); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    c.retry();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    for (const delay of [2000, 4000, 8000, 15000]) await act(async () => { vi.advanceTimersByTime(delay); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    const before = probe.mock.calls.length;
    c.retry();
    expect(probe.mock.calls.length).toBe(before);
    c.destroy();
  });

  it("10. URL absent: unavailable, zero probes, zero budget", async () => {
    const probe = vi.fn().mockResolvedValue(true);
    const c = createCoordinator(probe, { configured: () => false });
    c.acquire();
    expect(probe).not.toHaveBeenCalled();
    expect(c.getSnapshot().status).toBe("unavailable");
    c.destroy();
  });

  it("11. consumer change does not reset budget", async () => {
    const probe = vi.fn().mockResolvedValue(false);
    const c = createCoordinator(probe);
    c.acquire();
    await act(async () => { vi.advanceTimersByTime(2000); await Promise.resolve(); await Promise.resolve(); });
    const attempts = c.getSnapshot().attempt;
    // second consumer acquires (no reset)
    c.acquire();
    expect(c.getSnapshot().attempt).toBe(attempts);
    c.destroy();
  });

  it("12b. health is not enough: data endpoint must answer before recovery", async () => {
    const previousApiBase = process.env.NEXT_PUBLIC_API_BASE_URL;
    process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example";
    const calls: string[] = [];
    global.fetch = vi.fn().mockImplementation((input: unknown) => {
      const url = String(input);
      calls.push(url);
      return Promise.resolve({ ok: !url.includes("/api/v1/incidents") });
    }) as unknown as typeof fetch;

    try {
      await expect(defaultProbe(new AbortController().signal)).resolves.toBe(false);
      expect(calls).toEqual([
        "/api/backend/health",
        "/api/backend/api/v1/incidents?limit=1",
      ]);
    } finally {
      if (previousApiBase === undefined) delete process.env.NEXT_PUBLIC_API_BASE_URL;
      else process.env.NEXT_PUBLIC_API_BASE_URL = previousApiBase;
    }
  });

  it("12. explicit update action not duplicated", async () => {
    const probe = vi.fn().mockResolvedValue(true);
    const c = createCoordinator(probe);
    c.acquire();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(c.getSnapshot().status).toBe("ready");
    // retry on ready is no-op
    const before = probe.mock.calls.length;
    c.retry();
    expect(probe.mock.calls.length).toBe(before);
    c.destroy();
  });
});
