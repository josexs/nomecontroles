"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { getSharedCoordinator, createCoordinator, type Coordinator } from "./backend-wakeup-coordinator";

type Options = {
  enabled: boolean;
  /** Optional custom health probe (for tests). When provided, uses isolated local coordinator. */
  probe?: (signal: AbortSignal) => Promise<boolean>;
};

export function useBackendWakeup({ enabled, probe }: Options) {
  const localRef = useRef<Coordinator | null>(null);
  if (probe && !localRef.current) localRef.current = createCoordinator(probe);
  const coordinator = probe ? (localRef.current as Coordinator) : getSharedCoordinator();

  const snapshot = useSyncExternalStore(coordinator.subscribe, coordinator.getSnapshot, () => ({ status: "unknown" as const, attempt: 0, canRetry: false }));

  useEffect(() => {
    if (!enabled) return;
    coordinator.acquire();
    return () => coordinator.release();
  }, [enabled, coordinator]);

  const retry = useCallback(() => coordinator.retry(), [coordinator]);
  return { status: enabled ? snapshot.status : "unknown", attempt: snapshot.attempt, canRetry: snapshot.canRetry, reason: snapshot.reason, retry };
}
