"use client";

import { useEffect, useState } from "react";
import { Camera, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Camera as CameraType } from "@/types/traffic";

const PALETTES: Record<string, { a: string; b: string; c: string }> = {
  highway: { a: "#16202B", b: "#223041", c: "#2E4055" },
  urban: { a: "#151C24", b: "#24303D", c: "#3A4552" },
  coast: { a: "#13202A", b: "#1E3342", c: "#2F4A5C" },
  mountain: { a: "#171D24", b: "#2A313B", c: "#3F4A56" },
  interchange: { a: "#161D27", b: "#253140", c: "#34465A" },
  neutral: { a: "#141A22", b: "#1E2630", c: "#2A3441" },
};

export type CameraImageStatus = "no-image" | "loading" | "ready" | "error";

export function CameraPlaceholder({
  variant,
  live,
  className,
}: {
  variant?: CameraType["demoVariant"];
  live?: boolean;
  className?: string;
}) {
  const p = PALETTES[variant ?? "neutral"] ?? PALETTES["neutral"];
  return (
    <div className={cn("relative overflow-hidden bg-[#10161D]", className)} aria-hidden="true">
      <svg viewBox="0 0 640 360" className="h-full w-full" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id={`sky-${variant ?? "neutral"}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={p.a} />
            <stop offset="100%" stopColor={p.b} />
          </linearGradient>
        </defs>
        <rect width="640" height="360" fill={`url(#sky-${variant ?? "neutral"})`} />
        <rect x="0" y="210" width="640" height="150" fill="#0E1319" />
        <path d="M0 250 L640 250" stroke={p.c} strokeWidth="2" />
        <path d="M0 305 L640 305" stroke={p.c} strokeWidth="2" />
        <path d="M0 278 L640 278" stroke="#FF6B35" strokeWidth="2" strokeDasharray="18 16" opacity="0.35" />
        <path d="M60 210 L220 140 L360 170 L520 110 L640 150 L640 210 Z" fill="#121922" />
        <path d="M0 210 L120 165 L240 210 Z" fill="#141C26" />
        <rect x="430" y="170" width="10" height="80" fill="#2A3441" />
        <rect x="180" y="175" width="8" height="75" fill="#2A3441" />
        <g fill="#1B2430" stroke="#2A3441" strokeWidth="1">
          <rect x="70" y="286" width="70" height="24" rx="4" />
          <rect x="260" y="258" width="84" height="28" rx="4" />
          <rect x="470" y="292" width="76" height="24" rx="4" />
        </g>
        <g fill="#0B0E12" opacity="0.5">
          <rect x="0" y="0" width="640" height="360" />
        </g>
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="rounded-xl border border-white/[0.10] bg-[#0F141A]/85 px-3 py-2.5 text-center backdrop-blur-sm">
          <Camera className="mx-auto h-5 w-5 text-text-secondary" aria-hidden="true" />
          <p className="mt-1 text-[11px] font-medium text-text-secondary">{live ? "Imagen no disponible" : "Imagen de ejemplo"}</p>
          <p className="text-[10px] text-text-secondary/70">{live ? "La fuente no la publica ahora mismo" : "Sin señal real"}</p>
        </div>
      </div>
      <div className="absolute left-3 top-3 rounded-md border border-white/[0.08] bg-[#0F141A]/80 px-2 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-text-secondary backdrop-blur-sm">
        {live ? "Sin imagen" : "DEMO"}
      </div>
    </div>
  );
}

export function withRefreshToken(src: string, token?: number): string {
  if (!token) return src;
  try {
    const u = new URL(src);
    u.searchParams.set("_r", String(token));
    return u.toString();
  } catch {
    const sep = src.includes("?") ? "&" : "?";
    return `${src}${sep}_r=${encodeURIComponent(String(token))}`;
  }
}

type CameraImageProps = {
  /** Direct DGT URL. Nothing is proxied or stored: the browser fetches it. */
  src?: string | null;
  alt: string;
  variant?: CameraType["demoVariant"];
  live?: boolean;
  className?: string;
  /** Load immediately (visible detail). Mosaic/thumbnail callers omit it. */
  eager?: boolean;
  /** Change to force a refresh (cache-bust applied only when > 0). */
  refreshToken?: number;
  onStatusChange?: (status: CameraImageStatus) => void;
};

/** Real camera still loaded straight from DGT, with honest fallbacks. */
export function CameraImage({ src, alt, variant, live, className, eager, refreshToken, onStatusChange }: CameraImageProps) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    setLoaded(false);
  }, [src, refreshToken]);

  useEffect(() => {
    if (!src) onStatusChange?.("no-image");
    else if (failed) onStatusChange?.("error");
    else if (loaded) onStatusChange?.("ready");
    else onStatusChange?.("loading");
  }, [src, failed, loaded, onStatusChange]);

  if (!src || failed) {
    return <CameraPlaceholder variant={variant} live={live} className={className} />;
  }

  const resolvedSrc = withRefreshToken(src, refreshToken);

  return (
    <div className={cn("relative overflow-hidden bg-[#10161D]", className)}>
      {/* Plain <img> is required: next/image would route bytes through our
          server (proxy), but DGT images must load directly in the browser. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={resolvedSrc}
        alt={alt}
        loading={eager ? "eager" : "lazy"}
        referrerPolicy="no-referrer"
        draggable={false}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className="absolute inset-0 h-full w-full object-cover"
      />
      {!loaded && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#10161D]/55">
          <div className="inline-flex items-center gap-2 rounded-xl border border-white/[0.10] bg-[#0F141A]/85 px-3 py-2 text-[11px] text-text-secondary backdrop-blur-sm">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            Cargando imagen…
          </div>
        </div>
      )}
      <div className="absolute left-3 top-3 rounded-md border border-white/[0.08] bg-[#0F141A]/80 px-2 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-text-secondary backdrop-blur-sm">
        Imagen DGT
      </div>
    </div>
  );
}
