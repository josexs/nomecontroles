"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Filter, Grid2X2, LayoutGrid, MapPin, Clock, ShieldCheck, AlertTriangle, RefreshCw, Pause, Play, Info } from "lucide-react";
import { Panel, PanelHeader, EmptyState } from "@/components/ui/panel";
import { CameraStatusBadge, FreshnessLabel } from "@/components/ui/status";
import { CameraImage, type CameraImageStatus } from "@/components/ui/camera-image";
import { cn, formatCameraStatus, formatCameraDirection } from "@/lib/utils";
import { describeSourceFreshness, formatFreshnessDate } from "@/lib/freshness";
import type { Camera as CameraType } from "@/types/traffic";
import type { DataMode, SourceStatus } from "@/lib/api";

type CamerasViewProps = {
  query: string;
  road: string;
  status: string;
  selectedId: string;
  view: string;
  cameras: CameraType[];
  total: number;
  mode: DataMode;
  error?: string;
  sourceStatus: SourceStatus[];
};

type RefreshInterval = 0 | 60 | 90 | 120;
const REFRESH_OPTIONS: { value: RefreshInterval; label: string }[] = [
  { value: 60, label: "60 s" },
  { value: 90, label: "90 s" },
  { value: 120, label: "120 s" },
  { value: 0, label: "Desactivada" },
];

const MOSAIC_SIZES = [1, 4, 9, 20] as const;
type MosaicSize = (typeof MOSAIC_SIZES)[number];

function matchesQuery(camera: CameraType, q: string) {
  if (!q) return true;
  const hay = `${camera.name} ${camera.road} ${camera.province ?? ""} ${camera.direction ?? ""}`.toLowerCase();
  return hay.includes(q.toLowerCase());
}

function formatClock(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function statusLabel(status: CameraImageStatus | undefined): string {
  switch (status) {
    case "ready":
      return "Disponible";
    case "loading":
      return "Cargando";
    case "error":
      return "Error de carga";
    case "no-image":
      return "Sin imagen";
    default:
      return "Pendiente";
  }
}

export function CamerasView({ query, road, status, selectedId, view, cameras, total, mode, error, sourceStatus }: CamerasViewProps) {
  const isDemo = mode === "demo-fallback";
  const primarySource = sourceStatus.find((s) => s.sourceKey === "dgt_cameras_v37") ?? sourceStatus[0];
  const sourceFreshness = describeSourceFreshness(primarySource?.freshness);
  const lastCorrect = formatFreshnessDate(primarySource?.lastSuccessAt);
  const roads = Array.from(new Set(cameras.map((c) => c.road))).sort();
  const statuses = ["available", "unavailable", "unknown"] as const;

  const filtered = useMemo(() => cameras.filter((camera) => {
    if (!matchesQuery(camera, query)) return false;
    if (road && camera.road !== road) return false;
    if (status && camera.status !== status) return false;
    return true;
  }), [cameras, query, road, status]);

  const selected = cameras.find((c) => c.id === selectedId) ?? filtered[0] ?? cameras[0];
  const isMosaic = view === "mosaic";

  const [mosaicSize, setMosaicSize] = useState<MosaicSize>(4);
  const [autoRefreshSec, setAutoRefreshSec] = useState<RefreshInterval>(120);
  const [refreshTokens, setRefreshTokens] = useState<Record<string, number>>({});
  const [lastConsultedById, setLastConsultedById] = useState<Record<string, string>>({});
  const [statusById, setStatusById] = useState<Record<string, CameraImageStatus>>({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);

  const visibleIdsRef = useRef<Set<string>>(new Set());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const refreshInFlightRef = useRef(false);
  const mountedRef = useRef(true);

  // The full catalog is needed for the road dropdown and counts, but
  // rendering ~2000 rows at once stalls the browser. Show the first
  // chunk and ask for narrower filters instead of silent truncation.
  const maxListRows = 100;
  const visibleList = filtered.slice(0, maxListRows);
  const mosaicItems = filtered.slice(0, mosaicSize);
  const mosaicIdsKey = useMemo(() => mosaicItems.map((c) => c.id).join("|"), [mosaicItems]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    // Page visibility: pause/resume automatic refresh.
    const onVis = () => {
      const visible = document.visibilityState === "visible";
      setPageVisible(visible);
    };
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const markConsulted = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const now = new Date().toISOString();
    setLastConsultedById((prev) => {
      const next = { ...prev };
      for (const id of ids) next[id] = now;
      return next;
    });
  }, []);

  const handleStatusChange = useCallback((id: string, st: CameraImageStatus) => {
    setStatusById((prev) => (prev[id] === st ? prev : { ...prev, [id]: st }));
  }, []);

  // Observe mosaic/detail camera elements so we refresh only visible ones.
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    observerRef.current?.disconnect();
    visibleIdsRef.current.clear();
    const obs = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.cameraId;
        if (!id) continue;
        if (entry.isIntersecting) visibleIdsRef.current.add(id);
        else visibleIdsRef.current.delete(id);
      }
    }, { threshold: 0.1 });
    observerRef.current = obs;
    // Observe current nodes after render.
    const nodes = document.querySelectorAll<HTMLElement>("[data-camera-id]");
    nodes.forEach((n) => obs.observe(n));
    return () => {
      obs.disconnect();
      visibleIdsRef.current.clear();
      if (observerRef.current === obs) observerRef.current = null;
    };
  }, [isMosaic, mosaicIdsKey, selected?.id]);

  const getRefreshTargets = useCallback((): string[] => {
    if (isDemo) return [];
    const rendered = isMosaic ? mosaicItems.map((c) => c.id) : (selected?.id ? [selected.id] : []);
    // If IntersectionObserver is unavailable, treat rendered images as visible.
    if (typeof IntersectionObserver === "undefined") return rendered;
    const tracked = visibleIdsRef.current;
    const visible = rendered.filter((id) => tracked.has(id));
    // If nothing was tracked yet, fall back to rendered (initial paint).
    if (visible.length === 0 && tracked.size === 0) return rendered;
    return visible;
  }, [isDemo, isMosaic, mosaicItems, selected?.id]);

  const runRefresh = useCallback(async (ids: string[]) => {
    const unique = Array.from(new Set(ids));
    if (unique.length === 0 || refreshInFlightRef.current || !mountedRef.current) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    refreshInFlightRef.current = true;
    setIsRefreshing(true);
    try {
      // Staggered refresh with limited concurrency (avoid 20-at-once bursts).
      const concurrency = 4;
      for (let i = 0; i < unique.length; i += concurrency) {
        if (!mountedRef.current) break;
        if (typeof document !== "undefined" && document.visibilityState !== "visible") break;
        const batch = unique.slice(i, i + concurrency);
        const now = new Date().toISOString();
        setRefreshTokens((prev) => {
          const next = { ...prev };
          for (const id of batch) next[id] = (next[id] ?? 0) + 1;
          return next;
        });
        setLastConsultedById((prev) => {
          const next = { ...prev };
          for (const id of batch) next[id] = now;
          return next;
        });
        // Stagger between batches (except last).
        if (i + concurrency < unique.length) {
          await new Promise((r) => setTimeout(r, 250));
          if (!mountedRef.current) break;
          if (typeof document !== "undefined" && document.visibilityState !== "visible") break;
        }
      }
    } finally {
      refreshInFlightRef.current = false;
      if (mountedRef.current) setIsRefreshing(false);
    }
  }, []);

  const manualRefresh = useCallback(() => {
    if (isRefreshing) return;
    const ids = getRefreshTargets();
    // If observer hasn't marked anything (initial), fall back to rendered images.
    const fallback = isMosaic ? mosaicItems.map((c) => c.id) : (selected?.id ? [selected.id] : []);
    void runRefresh(ids.length > 0 ? ids : fallback);
  }, [isRefreshing, getRefreshTargets, isMosaic, mosaicItems, selected?.id, runRefresh]);

  // Auto-refresh timer.
  useEffect(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (autoRefreshSec <= 0 || !pageVisible || isDemo) return;
    timerRef.current = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (refreshInFlightRef.current) return;
      const ids = getRefreshTargets();
      if (ids.length === 0) return;
      void runRefresh(ids);
    }, autoRefreshSec * 1000);
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [autoRefreshSec, pageVisible, isDemo, getRefreshTargets, runRefresh]);

  // Mark rendered cameras as consulted on first client render.
  useEffect(() => {
    const ids = isMosaic ? mosaicItems.map((c) => c.id) : (selected?.id ? [selected.id] : []);
    if (ids.length === 0) return;
    markConsulted(ids.filter((id) => !lastConsultedById[id]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMosaic, mosaicIdsKey, selected?.id]);

  const buildHref = (overrides: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    const next = { q: query, road, status, camara: selectedId, vista: view, ...overrides };
    for (const [k, v] of Object.entries(next)) {
      if (v) params.set(k, v);
    }
    const qs = params.toString();
    return `/camaras${qs ? `?${qs}` : ""}`;
  };

  const selectedLastConsulted = selected ? lastConsultedById[selected.id] : undefined;
  const selectedStatus = selected ? statusById[selected.id] : undefined;

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">Red de cámaras</p>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">
            Cámaras de tráfico
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
Catálogo de cámaras DGT (metadatos normalizados vía backend). Imágenes cargadas directamente desde DGT, sin almacenamiento.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-text-secondary">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {lastCorrect ? <>Última lectura correcta: {lastCorrect}</> : <>Estado de fuente: sin lectura correcta registrada</>}
            {!isDemo && <span className={sourceFreshness.tone === "warning" ? " text-warning" : sourceFreshness.tone === "success" ? " text-success" : ""}> · {sourceFreshness.label}</span>}
          </span>
        </div>
      </div>

      {isDemo ? (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>
            <span className="font-medium text-text-primary">Fuente no disponible:</span>{" "}no se pudieron cargar las cámaras desde la API en este momento.
          </span>
        </div>
      ) : (
        <div className={cn(
          "flex items-start gap-3 rounded-lg border px-4 py-3 text-sm text-text-secondary",
          sourceFreshness.isStale ? "border-warning/20 bg-warning/[0.06]" : "border-border bg-surface",
        )}>
          {sourceFreshness.isStale ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          ) : sourceFreshness.isUnavailable ? (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          ) : (
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          )}
          <span>
            <span className="font-medium text-text-primary">
              {sourceFreshness.isStale ? "Datos pueden estar desactualizados:" : sourceFreshness.isUnavailable ? "Estado de fuente no disponible:" : "Fuente conectada:"}
            </span>{" "}
            DGT DATEX2 v3.7 vía backend. {total} cámaras en catálogo. Imágenes en directo desde DGT (hotlink).
            {sourceFreshness.isStale && (lastCorrect ? <> Última lectura correcta: {lastCorrect}.</> : <> No hay hora de última lectura correcta.</>)}
            {sourceFreshness.isUnavailable && <> No se confirma una lectura correcta reciente.</>}
          </span>
        </div>
      )}
      {error && !isDemo && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>Aviso de fuente: {error}</span>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-4">
          <Panel>
            <PanelHeader
              title="Filtros"
              description="Busca por nombre, carretera o provincia."
            />
            <div className="space-y-4 p-4 sm:p-5">
              <form action="/camaras" method="get" className="space-y-4">
                {view && <input type="hidden" name="vista" value={view} />}
                {selectedId && <input type="hidden" name="camara" value={selectedId} />}
                <div>
                  <label htmlFor="q" className="mb-1.5 block text-sm font-medium text-text-primary">
                    Buscar
                  </label>
                  <input
                    id="q"
                    name="q"
                    type="search"
                    defaultValue={query}
                    placeholder="Ej. A-6, Valencia, M-30..."
                    className="h-10 w-full rounded-lg border border-border bg-background/50 px-3 text-sm text-text-primary placeholder:text-text-secondary/70 focus:border-brand/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="road" className="mb-1.5 block text-sm font-medium text-text-primary">
                    Carretera
                  </label>
                  <select
                    id="road"
                    name="road"
                    defaultValue={road}
                    className="h-10 w-full rounded-lg border border-border bg-background/50 px-3 text-sm text-text-primary focus:border-brand/60 focus:outline-none"
                  >
                    <option value="">Todas las carreteras</option>
                    {roads.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="status" className="mb-1.5 block text-sm font-medium text-text-primary">
                    Disponibilidad
                  </label>
                  <select
                    id="status"
                    name="status"
                    defaultValue={status}
                    className="h-10 w-full rounded-lg border border-border bg-background/50 px-3 text-sm text-text-primary focus:border-brand/60 focus:outline-none"
                  >
                    <option value="">Cualquier estado</option>
                    {statuses.map((s) => (
                      <option key={s} value={s}>{formatCameraStatus(s)}</option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-[#11161C] transition-colors hover:bg-brand-soft"
                  >
                    <Filter className="h-4 w-4" aria-hidden="true" />
                    Aplicar filtros
                  </button>
                  {(query || road || status) && (
                    <Link
                      href="/camaras"
                      className="inline-flex h-10 items-center justify-center rounded-lg border border-border px-4 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
                    >
                      Limpiar
                    </Link>
                  )}
                </div>
              </form>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="Resultados"
              description={
                isDemo
                  ? `${filtered.length} cámara${filtered.length === 1 ? "" : "s"} en la vista actual.`
                  : `${filtered.length} en vista · ${total} en catálogo.`
              }
            />
            {filtered.length === 0 ? (
              <EmptyState
                title="No hay cámaras con esos filtros"
                description="Prueba a ampliar la búsqueda o limpia los filtros."
              />
            ) : (
              <>
              <ul className="max-h-[520px] divide-y divide-border overflow-y-auto scrollbar-thin">
                {visibleList.map((camera) => {
                  const active = camera.id === selected?.id;
                  return (
                    <li key={camera.id}>
                      <Link
                        href={buildHref({ camara: camera.id })}
                        className={cn(
                          "flex items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-raised/50 sm:px-5",
                          active && "bg-brand/[0.06]",
                        )}
                        aria-current={active ? "true" : undefined}
                      >
                        <span className={cn(
                          "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border",
                          active ? "border-brand/30 bg-brand/10 text-brand" : "border-border bg-surface-raised text-text-secondary",
                        )}>
                          <Camera className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-text-primary">{camera.name}</span>
                          <span className="mt-0.5 block text-xs text-text-secondary">{camera.province} · {formatCameraDirection(camera.direction)}</span>
                          <span className="mt-1.5 block">
                            <CameraStatusBadge status={camera.status} />
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
              {filtered.length > visibleList.length && (
                <p className="border-t border-border px-4 py-2.5 text-xs text-text-secondary sm:px-5">
                  Mostrando {visibleList.length} de {filtered.length} cámaras en la vista. Afina los filtros para ver el resto.
                </p>
              )}
              </>
            )}
          </Panel>
        </div>

        <div className="space-y-5 xl:col-span-8">
          <Panel className="overflow-hidden">
            {!selected ? (
              <div className="px-4 py-10 sm:px-5">
                <EmptyState
                  title="No hay cámaras para mostrar"
                  description={
                    isDemo
                      ? "El backend no está disponible y no hay fichas que mostrar."
                      : "La fuente aún no ha publicado cámaras o los filtros excluyen todo el catálogo."
                  }
                />
              </div>
            ) : (
            <>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-4 py-4 sm:px-5">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-secondary">Ficha de cámara</p>
                <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-text-primary">
                  {selected.name}
                </h2>
                <p className="mt-1 text-sm text-text-secondary">
                  {selected.road} · {selected.province}{selected.region ? ` · ${selected.region}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  href={buildHref({ vista: "grid" })}
                  className={cn(
                    "inline-flex h-9 w-9 items-center justify-center rounded-lg border transition-colors",
                    !isMosaic ? "border-brand/30 bg-brand/10 text-brand" : "border-border text-text-secondary hover:bg-surface-raised hover:text-text-primary",
                  )}
                  aria-label="Vista individual"
                  aria-pressed={!isMosaic}
                >
                  <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href={buildHref({ vista: "mosaic" })}
                  className={cn(
                    "inline-flex h-9 w-9 items-center justify-center rounded-lg border transition-colors",
                    isMosaic ? "border-brand/30 bg-brand/10 text-brand" : "border-border text-text-secondary hover:bg-surface-raised hover:text-text-primary",
                  )}
                  aria-label="Vista mosaico"
                  aria-pressed={isMosaic}
                >
                  <Grid2X2 className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>

            {/* Refresh controls */}
            <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
              {isMosaic && (
                <label className="flex items-center gap-2 text-xs text-text-secondary">
                  <span>Mosaico</span>
                  <select
                    aria-label="Tamaño del mosaico"
                    value={mosaicSize}
                    onChange={(e) => setMosaicSize(Number(e.target.value) as MosaicSize)}
                    className="h-8 rounded-md border border-border bg-background/50 px-2 text-xs text-text-primary"
                  >
                    {MOSAIC_SIZES.map((n) => (
                      <option key={n} value={n}>{n} {n === 1 ? "cámara" : "cámaras"}</option>
                    ))}
                  </select>
                </label>
              )}

              <label className="flex items-center gap-2 text-xs text-text-secondary">
                <span>Auto-refresco</span>
                <select
                  aria-label="Intervalo de auto-refresco"
                  value={autoRefreshSec}
                  onChange={(e) => setAutoRefreshSec(Number(e.target.value) as RefreshInterval)}
                  className="h-8 rounded-md border border-border bg-background/50 px-2 text-xs text-text-primary"
                >
                  {REFRESH_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                onClick={manualRefresh}
                disabled={isRefreshing || isDemo}
                className="inline-flex h-8 items-center gap-2 rounded-md border border-border px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Actualizar imágenes"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")} aria-hidden="true" />
                {isRefreshing ? "Actualizando…" : "Actualizar"}
              </button>

              {!pageVisible && autoRefreshSec > 0 && !isDemo && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-warning">
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  Pausado (pestaña en segundo plano)
                </span>
              )}
              {pageVisible && autoRefreshSec > 0 && !isDemo && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-text-secondary">
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Auto cada {autoRefreshSec}s (solo visibles)
                </span>
              )}

              <span className="ml-auto text-[11px] text-text-secondary">
                Última consulta: {formatClock(selectedLastConsulted ?? (isMosaic ? mosaicItems.map(c => lastConsultedById[c.id]).find(Boolean) : undefined))}
              </span>
            </div>

            {!isMosaic ? (
              <div>
                <div data-camera-id={selected.id}>
                  <CameraImage
                    src={selected.imageUrl}
                    alt={`Vista de la cámara ${selected.name}`}
                    variant={selected.demoVariant}
                    live={!isDemo}
                    eager
                    refreshToken={refreshTokens[selected.id] ?? 0}
                    onStatusChange={(st) => handleStatusChange(selected.id, st)}
                    className="aspect-video w-full"
                  />
                </div>
                <div className="grid gap-4 border-t border-border px-4 py-4 sm:grid-cols-2 sm:px-5">
                  <div className="space-y-3">
                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-text-secondary">Ubicación</p>
                      <p className="mt-1 flex items-center gap-2 text-sm text-text-primary">
                        <MapPin className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                        {selected.km ? `${selected.km} · ` : ""}{formatCameraDirection(selected.direction)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-text-secondary">Estado</p>
                      <div className="mt-1">
                        <CameraStatusBadge status={selected.status} />
                      </div>
                    </div>
                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-text-secondary">Estado de imagen</p>
                      <p className="mt-1 text-sm text-text-primary">{statusLabel(selectedStatus)}</p>
                      <p className="mt-1 text-xs text-text-secondary">
                        Última consulta: {formatClock(selectedLastConsulted)}
                        <span className="text-text-secondary/80"> · la hora real de captura DGT no es verificable desde el navegador</span>
                      </p>
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-text-secondary">Fuente y actualización</p>
                      <div className="mt-2">
                        <FreshnessLabel
                          freshness={selected.freshness}
                          updatedAt={selected.updatedAt}
                          sourceName={selected.source.name}
                        />
                      </div>
                    </div>
                    <div className="rounded-lg border border-border-subtle bg-background/40 px-3 py-2.5 text-xs leading-relaxed text-text-secondary">
                      <span className="font-medium text-text-primary">Nota:</span>{" "}imagen cargada directamente desde DGT (hotlink, sin almacenamiento). Si no carga, la fuente no la publica en este momento.
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 sm:p-5">
                <p className="mb-4 text-sm text-text-secondary">
                  Mosaico con las cámaras filtradas (imágenes directas desde DGT). El refresco automático solo actualiza imágenes visibles.
                </p>
                {filtered.length === 0 ? (
                  <EmptyState
                    title="No hay cámaras para el mosaico"
                    description="Ajusta los filtros o espera a la próxima lectura de la fuente."
                  />
                ) : (
                  <div className={cn(
                    "grid gap-3",
                    mosaicSize === 1 && "grid-cols-1",
                    mosaicSize === 4 && "grid-cols-1 sm:grid-cols-2",
                    mosaicSize === 9 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
                    mosaicSize === 20 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4",
                  )}>
                    {mosaicItems.map((camera) => (
                      <div
                        key={camera.id}
                        data-camera-id={camera.id}
                        className="group overflow-hidden rounded-lg border border-border bg-background/30"
                      >
                        <CameraImage
                          src={camera.imageUrl}
                          alt={`Vista de la cámara ${camera.name}`}
                          variant={camera.demoVariant}
                          live={!isDemo}
                          refreshToken={refreshTokens[camera.id] ?? 0}
                          onStatusChange={(st) => handleStatusChange(camera.id, st)}
                          className="aspect-video w-full"
                        />
                        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                          <div className="min-w-0">
                            <Link
                              href={buildHref({ camara: camera.id, vista: "grid" })}
                              className="block truncate text-sm font-medium text-text-primary group-hover:text-brand"
                            >
                              {camera.name}
                            </Link>
                            <p className="text-[11px] text-text-secondary">{camera.road} · {statusLabel(statusById[camera.id])}</p>
                            <p className="text-[10px] text-text-secondary/80">Consulta: {formatClock(lastConsultedById[camera.id])}</p>
                          </div>
                          <span className={cn(
                            "h-2 w-2 shrink-0 rounded-full",
                            (statusById[camera.id] === "ready" || (!statusById[camera.id] && camera.imageUrl)) ? "bg-success" :
                            statusById[camera.id] === "error" || statusById[camera.id] === "no-image" ? "bg-critical" :
                            statusById[camera.id] === "loading" ? "bg-warning" : "bg-text-secondary",
                          )} aria-label={statusLabel(statusById[camera.id])} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {filtered.length > mosaicSize && (
                  <p className="mt-3 text-xs text-text-secondary">
                    Mostrando {Math.min(mosaicSize, filtered.length)} de {filtered.length} cámaras en el mosaico. Ajusta filtros o tamaño para ver otras.
                  </p>
                )}
              </div>
            )}
            </>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
