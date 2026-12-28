"use client";

import {
  WAKEUP_BACKOFF_MS,
  WAKEUP_HEALTH_TIMEOUT_MS,
  WAKEUP_MAX_ATTEMPTS,
  WAKEUP_MAX_MANUAL_RETRIES,
  getBackendHealthUrl,
  type BackendAvailability,
} from "@/lib/backend-wakeup";

export type Snapshot = {
  status: BackendAvailability;
  attempt: number;
  canRetry: boolean;
  reason?: "missing-backend-url" | "max-attempts";
};

export type Coordinator = {
  subscribe: (fn: () => void) => () => void;
  getSnapshot: () => Snapshot;
  acquire: () => void;
  release: () => void;
  retry: () => void;
  destroy: () => void;
};


export type TimerHandle = { id: ReturnType<typeof setTimeout> };

export type CoordinatorDeps = {
  timers?: {
    setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
    clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
  };
  configured?: () => boolean;
};

export function createCoordinator(
  probe: ((signal: AbortSignal) => Promise<boolean>) | null,
  deps: CoordinatorDeps = {},
): Coordinator {
  const timers = deps.timers ?? { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id) };
  const isConfigured = deps.configured ?? (() => probe !== null);
  const INITIAL: Snapshot = isConfigured()
    ? { status: "unknown", attempt: 0, canRetry: false }
    : { status: "unavailable", attempt: 0, canRetry: false, reason: "missing-backend-url" };
  let snapshot: Snapshot = INITIAL;
  const listeners = new Set<() => void>();
  let refs = 0;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let abort: AbortController | null = null;
  let generation = 0;
  let manualRetries = 0;

  const emit = () => { for (const fn of listeners) fn(); };
  const setSnapshot = (next: Snapshot) => { snapshot = next; emit(); };
  const clearTimer = () => { if (timer) { timers.clearTimeout(timer); timer = null; } };

  const stop = () => {
    generation += 1;
    clearTimer();
    abort?.abort();
    abort = null;
    inFlight = false;
  };

  const finishReady = () => {
    stop();
    manualRetries = 0;
    setSnapshot({ status: "ready", attempt: snapshot.attempt, canRetry: false });
  };

  const finishError = (reason: Snapshot["reason"]) => {
    stop();
    setSnapshot({ status: "error", attempt: snapshot.attempt, canRetry: manualRetries < WAKEUP_MAX_MANUAL_RETRIES, reason });
  };

  const runCheck = async (gen: number) => {
    if (inFlight || gen !== generation) return;
    if (!isConfigured()) {
      stop();
      setSnapshot({ status: "unavailable", attempt: 0, canRetry: false, reason: "missing-backend-url" });
      return;
    }
    inFlight = true;
    const ctrl = new AbortController();
    abort = ctrl;
    const timeout = timers.setTimeout(() => ctrl.abort(), WAKEUP_HEALTH_TIMEOUT_MS);
    let ok = false;
    try {
      ok = await (probe as (s: AbortSignal) => Promise<boolean>)(ctrl.signal);
    } catch {
      ok = false;
    } finally {
      timers.clearTimeout(timeout);
      if (abort === ctrl) abort = null;
      inFlight = false;
    }
    if (gen !== generation) return;
    if (ok) {
      finishReady();
      return;
    }

    const nextAttempt = snapshot.attempt + 1;
    if (nextAttempt >= WAKEUP_MAX_ATTEMPTS) {
      snapshot = { ...snapshot, attempt: nextAttempt };
      finishError("max-attempts");
      return;
    }
    const delay = WAKEUP_BACKOFF_MS[Math.min(nextAttempt - 1, WAKEUP_BACKOFF_MS.length - 1)];
    setSnapshot({ status: "waking", attempt: nextAttempt, canRetry: false });
    clearTimer();
    if (gen !== generation) return;
    timer = timers.setTimeout(() => {
      timer = null;
      if (gen !== generation) return;
      void runCheck(gen);
    }, delay);
  };

  const start = () => {
    if (snapshot.status !== "unknown") return;
    generation += 1;
    clearTimer();
    abort?.abort();
    abort = null;
    inFlight = false;
    manualRetries = 0;
    setSnapshot({ status: "waking", attempt: 0, canRetry: false });
    void runCheck(generation);
  };

  return {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    getSnapshot() { return snapshot; },
    acquire() {
      refs += 1;
      if (refs === 1 && snapshot.status === "unknown") start();
    },
    release() {
      refs = Math.max(0, refs - 1);
      if (refs === 0) {
        stop();
        // Preserve budget across unmount/remount (StrictMode, route changes).
        // Do not reset manualRetries. Convert an in-flight waking episode to
        // error so it cannot get stuck without a timer.
        if (snapshot.status === "waking") {
          setSnapshot({ status: "error", attempt: snapshot.attempt, canRetry: manualRetries < WAKEUP_MAX_MANUAL_RETRIES, reason: "max-attempts" });
        }
      }
    },
    retry() {
      if (!isConfigured()) return;
      if (inFlight) return;
      if (snapshot.status === "ready") return;
      if (snapshot.status === "unavailable") return;
      if (snapshot.status !== "error") return;
      if (manualRetries >= WAKEUP_MAX_MANUAL_RETRIES) return;
      manualRetries += 1;
      generation += 1;
      clearTimer();
      abort?.abort();
      abort = null;
      inFlight = false;
      setSnapshot({ status: "waking", attempt: 0, canRetry: false });
      void runCheck(generation);
    },
    destroy() { stop(); listeners.clear(); },
  };
}

export async function defaultProbe(signal: AbortSignal): Promise<boolean> {
  const url = getBackendHealthUrl();
  if (!url) return false;
  try {
    const res = await fetch(url, { signal, cache: "no-store", headers: { Accept: "application/json" } });
    if (!res.ok) return false;
    // Health alone can turn green before the data endpoints answer. Treat the
    // service as ready only when the incident catalog also responds, so the
    // automatic refresh does not reload the same cold-start error.
    const dataUrl = url.replace(/\/health$/, "/api/v1/incidents?limit=1");
    if (dataUrl === url) return true;
    const dataRes = await fetch(dataUrl, { signal, cache: "no-store", headers: { Accept: "application/json" } });
    return dataRes.ok;
  } catch {
    return false;
  }
}

let sharedCoordinator: Coordinator | null = null;
export function getSharedCoordinator(): Coordinator {
  if (!sharedCoordinator) sharedCoordinator = createCoordinator(defaultProbe, { configured: () => !!getBackendHealthUrl() });
  return sharedCoordinator;
}
