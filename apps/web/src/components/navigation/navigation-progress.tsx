"use client";

import { Suspense, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useLinkStatus } from "next/link";

type NavProgressContextValue = {
  reportPending: (id: string, pending: boolean) => void;
};

const NavProgressContext = createContext<NavProgressContextValue | null>(null);

function RouteChangeWatcher({ onRouteChange }: { onRouteChange: () => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const routeKey = `${pathname}?${searchParams?.toString() ?? ""}`;
  const prevRef = useRef(routeKey);
  useEffect(() => {
    if (prevRef.current !== routeKey) {
      prevRef.current = routeKey;
      onRouteChange();
    }
  }, [routeKey, onRouteChange]);
  return null;
}

export function NavigationProgressProvider({ children }: { children: React.ReactNode }) {
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [visible, setVisible] = useState(false);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleRouteChange = useCallback(() => {
    setPendingIds(new Set());
  }, []);

  const hasPending = pendingIds.size > 0;

  useEffect(() => {
    if (hasPending) {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      // Delay showing to avoid flicker on very fast navigations.
      if (!visible && !showTimerRef.current) {
        showTimerRef.current = setTimeout(() => {
          showTimerRef.current = null;
          setVisible(true);
        }, 120);
      }
    } else {
      if (showTimerRef.current) {
        clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
      if (visible) {
        hideTimerRef.current = setTimeout(() => {
          setVisible(false);
          hideTimerRef.current = null;
        }, 150);
      }
    }
    return () => {
      if (showTimerRef.current) { clearTimeout(showTimerRef.current); showTimerRef.current = null; }
      if (hideTimerRef.current) { clearTimeout(hideTimerRef.current); hideTimerRef.current = null; }
    };
  }, [hasPending, visible]);

  const value = useMemo<NavProgressContextValue>(() => ({
    reportPending: (id: string, pending: boolean) => {
      setPendingIds((prev) => {
        const next = new Set(prev);
        if (pending) next.add(id);
        else next.delete(id);
        if (next.size === prev.size && [...next].every((x) => prev.has(x))) return prev;
        return next;
      });
    },
  }), []);

  return (
    <NavProgressContext.Provider value={value}>
      <Suspense fallback={null}>
        <RouteChangeWatcher onRouteChange={handleRouteChange} />
      </Suspense>
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-x-0 top-0 z-[80] h-0.5 overflow-hidden transition-opacity duration-150 ${visible ? "opacity-100" : "opacity-0"}`}
      >
        <div className="h-full w-1/3 rounded-r-full bg-brand/90 animate-[nav-progress_1.1s_ease-in-out_infinite] motion-reduce:animate-none motion-reduce:w-full motion-reduce:opacity-60" />
      </div>
      {children}
    </NavProgressContext.Provider>
  );
}

export function useReportLinkPending(id: string) {
  const ctx = useContext(NavProgressContext);
  const { pending } = useLinkStatus();
  useEffect(() => {
    if (!ctx) return;
    ctx.reportPending(id, pending);
    return () => ctx.reportPending(id, false);
  }, [ctx, id, pending]);
}
