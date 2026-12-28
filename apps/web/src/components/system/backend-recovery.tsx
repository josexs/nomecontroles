"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { BackendStatusBanner } from "./backend-status-banner";
import { useBackendWakeup } from "./use-backend-wakeup";

export function BackendRecovery({ enabled, message }: { enabled: boolean; message?: string }) {
  const router = useRouter();
  const autoRefreshCountRef = useRef(0);
  const { status, retry, canRetry } = useBackendWakeup({ enabled });

  const onRefresh = useCallback(() => {
    router.refresh();
  }, [router]);

  useEffect(() => {
    if (!enabled) {
      autoRefreshCountRef.current = 0;
      return;
    }
    if (status !== "ready" || autoRefreshCountRef.current >= 2) return;
    autoRefreshCountRef.current += 1;
    router.refresh();
  }, [enabled, status, router]);

  return <BackendStatusBanner status={status} onRetry={retry} onRefresh={onRefresh} canRetry={canRetry} message={message} />;
}
