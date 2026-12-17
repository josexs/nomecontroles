"use client";

import dynamic from "next/dynamic";
import type { StatsMapPoint } from "./stats-map";

const StatsMap = dynamic(() => import("./stats-map").then((m) => m.StatsMap), {
  ssr: false,
  loading: () => <div className="h-[420px] w-full animate-pulse rounded-xl border border-border bg-surface-raised/50 sm:h-[520px]" aria-hidden="true" />,
});

export function StatsMapClient({ points }: { points: StatsMapPoint[] }) {
  return <StatsMap points={points} />;
}
