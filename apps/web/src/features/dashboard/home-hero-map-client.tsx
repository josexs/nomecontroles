"use client";

import dynamic from "next/dynamic";
import type { Incident, Camera, SpeedControl } from "@/types/traffic";

const HomeHeroMapInner = dynamic(() => import("@/features/dashboard/home-hero-map").then((m) => m.HomeHeroMap), {
  ssr: false,
  loading: () => (
    <div className="relative h-full min-h-[420px] w-full overflow-hidden rounded-[28px] border border-white/[0.08] bg-[#0a1017]">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_60%_50%_at_50%_30%,rgba(255,107,53,0.10),transparent_70%)]" />
      <div className="flex h-full items-center justify-center">
        <p className="text-sm text-text-secondary">Cargando mapa…</p>
      </div>
    </div>
  ),
});

export function HomeHeroMapClient(props: { incidents: Incident[]; cameras: Camera[]; controls: SpeedControl[] }) {
  return <HomeHeroMapInner {...props} />;
}
