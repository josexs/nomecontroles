"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef } from "react";
import { BackendStatusBanner } from "./backend-status-banner";
import { useBackendWakeup } from "./use-backend-wakeup";

export function BackendRecovery({ enabled, message }: { enabled: boolean; message?: string }) {
  const router = useRouter();
  const refreshedRef = useRef(false);
  const { status, retry, canRetry } = useBackendWakeup({ enabled });

  const onRefresh = useCallback(() => {
    if (refreshedRef.current) return;
    refreshedRef.current = true;
    router.refresh();
  }, [router]);

  return <BackendStatusBanner status={status} onRetry={retry} onRefresh={onRefresh} canRetry={canRetry} message={message} />;
}
