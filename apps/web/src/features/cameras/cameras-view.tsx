"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Filter, Grid2X2, LayoutGrid, MapPin, Clock, ShieldCheck, AlertTriangle, RefreshCw, Pause, Play, Info, Star } from "lucide-react";
import { Panel, PanelHeader, EmptyState } from "@/components/ui/panel";
import { CameraStatusBadge } from "@/components/ui/status";
import { CameraImage, type CameraImageStatus } from "@/components/ui/camera-image";
import { cn, filterValuesEqual, formatCameraStatus, formatCameraDirection, formatSourceName, uniqueFilterOptions } from "@/lib/utils";
import { describeSourceFreshness, formatFreshnessDate } from "@/lib/freshness";
import { formatDateTime } from "@/lib/date";
import type { Camera as CameraType } from "@/types/traffic";
import { getCameraById, type DataMode, type SourceStatus } from "@/lib/api";
import { cameraPositionDetails, dedupeCameraRecords, matchesCameraQuery, normalizeLiveCamera } from "@/lib/cameras";
import { CAMERA_ZONES, cameraBelongsToZone, getCameraZone, isCameraZoneId } from "@/lib/camera-zones";
import { useCameraFavorites } from "@/lib/use-camera-favorites";

type CamerasViewProps = {
  query: string;
  road: string;
  province?: string;
  status: string;
  zone?: string;
  favoritesOnly?: boolean;
  selectedId: string;
  view: string;
  cameras: CameraType[];
  total: number;
  loadedCount?: number;
  possibleDuplicateRecords?: number;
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
  return matchesCameraQuery(camera, q);
}

function formatClock(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/Madrid" })} (Madrid)`;
}

function statusLabel(status: CameraImageStatus | undefined): string {
  switch (status) {
    case "ready":
      return "Cargada";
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

export function CamerasView({ query, road, province = "", status, zone = "", favoritesOnly = false, selectedId, view, cameras, total, mode, error, sourceStatus, possibleDuplicateRecords = 0 }: CamerasViewProps) {
  const isDemo = mode === "demo-fallback";
  const primarySource = sourceStatus.find((s) => s.sourceKey === "dgt_cameras_v37") ?? sourceStatus[0];
  const sourceFreshness = describeSourceFreshness(primarySource?.freshness);
  const lastCorrect = formatFreshnessDate(primarySource?.lastSuccessAt);
  const { favoriteIds, isFavorite, toggleFavorite, hasLoaded: favoritesLoaded } = useCameraFavorites();
  const [favoriteCameras, setFavoriteCameras] = useState<CameraType[]>([]);
  const [favoritesFetchLoading, setFavoritesFetchLoading] = useState(favoritesOnly);
  const attemptedFavoriteIdsRef = useRef<Set<string>>(new Set());
  const catalog = useMemo(() => dedupeCameraRecords([...cameras, ...favoriteCameras]), [cameras, favoriteCameras]);

  useEffect(() => {
    if (!favoritesOnly || !favoritesLoaded) return;
    const known = new Set<string>();
    for (const camera of catalog) {
      const sourceId = typeof camera.sourceId === "string" ? camera.sourceId.trim() : "";
      if (camera.id) known.add(camera.id);
      if (sourceId) {
        known.add(sourceId);
        known.add(`dgtcam:${sourceId}`);
      }
    }
    const missing = favoriteIds.filter((id) => !known.has(id) && !attemptedFavoriteIdsRef.current.has(id));
    if (missing.length === 0) {
      setFavoritesFetchLoading(false);
      return;
    }
    for (const id of missing) attemptedFavoriteIdsRef.current.add(id);
    let cancelled = false;
    setFavoritesFetchLoading(true);
    void Promise.all(missing.map(async (storedId) => {
      const candidate = storedId.startsWith("dgtcam:") ? storedId : `dgtcam:${storedId}`;
      const result = await getCameraById(candidate, undefined, 8000);
      if (result.item) return normalizeLiveCamera(result.item);
      return null;
    })).then((results) => {
      if (cancelled) return;
      const found = results.filter((camera): camera is CameraType => Boolean(camera));
      setFavoriteCameras((current) => dedupeCameraRecords([...current, ...found]));
    }).finally(() => {
      if (!cancelled) setFavoritesFetchLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [favoritesOnly, favoritesLoaded, favoriteIds, catalog]);

  const favoritesLoading = favoritesOnly && (!favoritesLoaded || favoritesFetchLoading);
  const roads = uniqueFilterOptions(catalog.map((c) => c.road), "road");
  const provinces = uniqueFilterOptions(catalog.map((c) => c.province));
  const statuses = ["available", "unavailable", "unknown"] as const;
  const activeZone = isCameraZoneId(zone) ? zone : "";
  const activeZoneDef = getCameraZone(activeZone);
  const zoneKindLabel = activeZoneDef?.kind === "puerto"
    ? "Puerto"
    : activeZoneDef?.kind === "acceso"
      ? "Acceso / vertiente"
      : activeZoneDef?.kind === "conjunto"
        ? "Conjunto (puertos y accesos)"
        : null;

  const filtered = useMemo(() => catalog.filter((camera) => {
    if (!matchesQuery(camera, query)) return false;
    if (road && !filterValuesEqual(camera.road, road)) return false;
    if (province && !filterValuesEqual(camera.province, province)) return false;
    if (status && camera.status !== status) return false;
    if (activeZone && !cameraBelongsToZone((camera as { sourceId?: string }).sourceId, activeZone)) return false;
    if (favoritesOnly && (!favoritesLoaded || !isFavorite(camera))) return false;
    return true;
  }), [catalog, query, road, province, status, activeZone, favoritesOnly, favoritesLoaded, isFavorite]);

  const selected = favoritesOnly
    ? (catalog.find((c) => c.id === selectedId && isFavorite(c)) ?? filtered[0] ?? null)
    : (catalog.find((c) => c.id === selectedId) ?? filtered[0] ?? catalog[0]);
  const isMosaic = view === "mosaic";

  const [mosaicSize, setMosaicSize] = useState<MosaicSize>(4);
  const [visibleLimit, setVisibleLimit] = useState(100);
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

  const visibleList = filtered.slice(0, visibleLimit);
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
    const next = { q: query, road, province, status, zona: activeZone, favoritas: favoritesOnly ? "1" : "", camara: selectedId, vista: view, ...overrides };
    for (const [k, v] of Object.entries(next)) {
      if (v) params.set(k, v);
    }
    const qs = params.toString();
    return `/camaras${qs ? `?${qs}` : ""}`;
  };

  const selectedLastConsulted = selected ? lastConsultedById[selected.id] : undefined;
  const selectedStatus = selected ? statusById[selected.id] : undefined;
  const d2ResultCount = catalog.filter((c) => c.imageAvailability != null).length;
  const d2AvailableCount = catalog.filter((c) => c.imageAvailability?.status === "available").length;
  const hasD2Data = d2ResultCount > 0;
  const withImageCount = filtered.filter((c) => !!c.imageUrl).length;
  const hasFilters = !!(query || road || province || status || activeZone || favoritesOnly);

  return (
    <div className="mx-auto max-w-[1600px] space-y-6 px-4 py-5 sm:px-6 sm:py-6">
      {/* HERO */}
      <section className="relative overflow-hidden rounded-[28px] border border-white/[0.08] bg-[#0A1017]">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_70%_at_100%_0%,rgba(76,201,255,0.14),transparent_55%),radial-gradient(ellipse_40%_50%_at_0%_100%,rgba(255,107,53,0.08),transparent_60%)]" aria-hidden />
        <div className="pointer-events-none absolute inset-0 opacity-[0.08]" style={{backgroundImage:'linear-gradient(rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px)', backgroundSize:'48px 48px'}} aria-hidden />
        <div className="relative grid gap-6 px-5 py-7 sm:px-7 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
          <div>
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-information">
              <span className="h-px w-5 bg-information/70" aria-hidden />
              Red visual DGT
            </p>
            <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-text-primary sm:text-5xl">
              Cámaras <span className="text-text-secondary">de tráfico</span>
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
              Explora el catálogo oficial de cámaras de la DGT. Cada imagen se carga directamente desde la fuente cuando la consultas, sin almacenamiento intermedio.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3 text-xs text-text-secondary">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5">
                <Clock className="h-3.5 w-3.5" aria-hidden />
                {lastCorrect ? <>Última lectura: <span className="text-text-primary/80">{lastCorrect}</span></> : <>Fuente: sin lectura correcta registrada</>}
              </span>
              {!isDemo && (
                <span className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1.5",
                  sourceFreshness.tone === "warning" ? "border-warning/20 bg-warning/[0.06] text-warning" :
                  sourceFreshness.tone === "success" ? "border-success/20 bg-success/[0.06] text-success" :
                  "border-white/[0.08] bg-white/[0.03] text-text-secondary")}>
                  <span className={cn("h-1.5 w-1.5 rounded-full", sourceFreshness.tone === "warning" ? "bg-warning" : sourceFreshness.tone === "success" ? "bg-success" : "bg-text-secondary")} aria-hidden />
                  {sourceFreshness.label}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4 backdrop-blur-sm">
              <p className="text-[10px] uppercase tracking-[0.16em] text-text-secondary">Catálogo</p>
              <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-text-primary">{isDemo ? "—" : total}</p>
              <p className="mt-1 text-[11px] text-text-secondary">Cámaras publicadas</p>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4 backdrop-blur-sm">
              <p className="text-[10px] uppercase tracking-[0.16em] text-text-secondary">En vista</p>
              <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-information">{isDemo || favoritesLoading ? "—" : filtered.length}</p>
              <p className="mt-1 text-[11px] text-text-secondary">{hasFilters ? "Con filtros aplicados" : "Resultado actual"}</p>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4 backdrop-blur-sm">
              <p className="text-[10px] uppercase tracking-[0.16em] text-text-secondary">Imágenes disponibles</p>
              <p className={cn("mt-2 font-display font-semibold tracking-tight", hasD2Data ? "text-3xl text-success" : "text-xl text-text-secondary")}>{isDemo ? "—" : hasD2Data ? d2AvailableCount : "Sin comprobación reciente"}</p>
              <p className="mt-1 text-[11px] text-text-secondary">{hasD2Data ? `Comprobaciones de imagen (${d2ResultCount} con resultado)` : "Sin comprobaciones recientes"}</p>
              <p className="mt-1 text-[10px] text-text-secondary/70">Disponibilidad de imagen; no confirma captura reciente.</p>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4 backdrop-blur-sm">
              <p className="text-[10px] uppercase tracking-[0.16em] text-text-secondary">Con imagen</p>
              <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-brand">{isDemo || favoritesLoading ? "—" : withImageCount}</p>
              <p className="mt-1 text-[11px] text-text-secondary">URL oficial publicada</p>
            </div>
          </div>
        </div>
      </section>

      {/* STATUS BANNERS */}
      {possibleDuplicateRecords > 0 && !isDemo && (
        <div className="flex items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary" role="status">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-information" aria-hidden="true" />
          <span>
            Se han detectado {possibleDuplicateRecords} registros candidatos a posible duplicado (misma carretera y etiqueta, sin coordenadas, con identificadores distintos). No se han eliminado.
          </span>
        </div>
      )}

      {isDemo ? (
        <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span><span className="font-medium text-text-primary">Fuente no disponible.</span> No se pudieron cargar las cámaras desde la API en este momento.</span>
        </div>
      ) : sourceFreshness.isStale ? (
        <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span><span className="font-medium text-text-primary">Datos posiblemente desactualizados.</span>{lastCorrect ? ` Última lectura correcta: ${lastCorrect}.` : " No hay hora de última lectura correcta."}</span>
        </div>
      ) : sourceFreshness.isUnavailable ? (
        <div className="flex items-start gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <span><span className="font-medium text-text-primary">Estado de fuente no confirmado.</span> No se confirma una lectura correcta reciente.</span>
        </div>
      ) : null}
      {error && !isDemo && (
        <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>No se ha podido actualizar la fuente en este momento. Los datos mostrados pueden estar incompletos.</span>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-12">
        {/* LEFT: filters + list */}
        <div className="space-y-5 xl:col-span-4">
          <div className="rounded-3xl border border-white/[0.07] bg-surface/60 backdrop-blur-sm">
            <div className="border-b border-white/[0.06] px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Filter className="h-4 w-4 text-information" aria-hidden="true" />
                  <h2 className="font-display text-base font-semibold text-text-primary">Explorar cámaras</h2>
                </div>
                {hasFilters && (
                  <Link href="/camaras" className="text-xs font-medium text-text-secondary hover:text-text-primary">Limpiar</Link>
                )}
              </div>
              <p className="mt-1 text-sm text-text-secondary">Busca por carretera, provincia o nombre.</p>
            </div>
            <div className="p-5">
              <form key={[query, road, province, status, activeZone, favoritesOnly ? "1" : ""].join("|")} action="/camaras" method="get" className="space-y-4">
                {view && <input type="hidden" name="vista" value={view} />}
                {selectedId && <input type="hidden" name="camara" value={selectedId} />}
                <div>
                  <label htmlFor="q" className="mb-1.5 block text-sm text-text-secondary">Búsqueda</label>
                  <input id="q" name="q" type="search" defaultValue={query} placeholder="Ej. A-6, Valencia, M-30..." className="h-10 w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 text-sm text-text-primary placeholder:text-text-secondary/60 focus:border-information/50 focus:outline-none focus:ring-1 focus:ring-information/30" />
                </div>
                <div>
                  <label htmlFor="zona" className="mb-1.5 block text-sm text-text-secondary">Zona</label>
                  <select id="zona" name="zona" defaultValue={activeZone} className="h-10 w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 text-sm text-text-primary focus:border-information/50 focus:outline-none">
                    <option value="">Todas las cámaras</option>
                    {CAMERA_ZONES.map((z) => (<option key={z.id} value={z.id}>{z.label}</option>))}
                  </select>
                  <p className="mt-2 text-[11px] leading-relaxed text-text-secondary/80">
                    Valdesquí: sin cámara dedicada confirmada en el catálogo DGT consultado. No se asignan cámaras por proximidad.
                  </p>
                  {activeZoneDef && (
                    <details className="mt-2 rounded-xl border border-white/[0.07] bg-black/15 px-3 py-2.5 text-[11px] leading-relaxed text-text-secondary">
                      <summary className="cursor-pointer font-medium text-text-primary/90">Contexto de zona</summary>
                      <div className="mt-1 space-y-0.5">
                        <p><span className="text-text-secondary/70">Tipo:</span> {zoneKindLabel}.</p>
                        <p><span className="text-text-secondary/70">Cámaras incluidas:</span> {activeZoneDef.sourceIds.length}.</p>
                        <p><span className="text-text-secondary/70">POV/orientación:</span> no verificada.</p>
                        <p><span className="text-text-secondary/70">Hora de captura DGT:</span> no confirmada.</p>
                        <p><span className="text-text-secondary/70">Comprobaciones de imagen:</span> {hasD2Data ? "hay datos de disponibilidad (no confirma captura reciente)." : "sin comprobaciones activas."}</p>
                      </div>
                    </details>
                  )}
                </div>
                <div>
                  <label htmlFor="favoritas" className="mb-1.5 block text-sm text-text-secondary">Favoritas</label>
                  <select id="favoritas" name="favoritas" defaultValue={favoritesOnly ? "1" : ""} className="h-10 w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 text-sm text-text-primary focus:border-information/50 focus:outline-none">
                    <option value="">Todas</option>
                    <option value="1">Solo favoritas</option>
                  </select>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
                  <div>
                    <label htmlFor="road" className="mb-1.5 block text-sm text-text-secondary">Carretera</label>
                    <select id="road" name="road" defaultValue={road} className="h-10 w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 text-sm text-text-primary focus:border-information/50 focus:outline-none">
                      <option value="">Todas las carreteras</option>
                      {roads.map((r) => (<option key={r} value={r}>{r}</option>))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="province" className="mb-1.5 block text-sm text-text-secondary">Provincia</label>
                    <select id="province" name="province" defaultValue={province} className="h-10 w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 text-sm text-text-primary focus:border-information/50 focus:outline-none">
                      <option value="">Todas las provincias</option>
                      {provinces.map((p) => (<option key={p} value={p}>{p}</option>))}
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="status" className="mb-1.5 block text-sm text-text-secondary">Estado del catálogo (DGT)</label>
                  <select id="status" name="status" defaultValue={status} className="h-10 w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 text-sm text-text-primary focus:border-information/50 focus:outline-none">
                    <option value="">Cualquier estado</option>
                    {statuses.map((st) => (<option key={st} value={st}>{formatCameraStatus(st)}</option>))}
                  </select>
                </div>
                <div className="flex gap-2 pt-1">
                  <button type="submit" className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-[#14110F] transition-colors hover:bg-brand-soft">
                    <Filter className="h-4 w-4" aria-hidden="true" />
                    Aplicar
                  </button>
                </div>
              </form>
            </div>
          </div>

          <div className="overflow-hidden rounded-3xl border border-white/[0.07] bg-surface/40 backdrop-blur-sm">
            <div className="border-b border-white/[0.06] px-5 py-4">
              <h2 className="font-display text-base font-semibold text-text-primary">Resultados</h2>
              <p className="mt-1 text-sm text-text-secondary">
                {favoritesLoading ? "Cargando favoritas guardadas en este navegador…" : isDemo ? `${filtered.length} cámara${filtered.length === 1 ? "" : "s"} en la vista actual.` : `${filtered.length} en vista · ${total} en catálogo.`}
              </p>
            </div>
            {favoritesLoading ? (
              <EmptyState
                title="Cargando favoritas"
                description="Comprobando las cámaras guardadas en este navegador."
              />
            ) : filtered.length === 0 ? (
              <EmptyState
                title={isDemo ? "Cámaras no disponibles" : hasFilters ? "No hay cámaras con esos filtros" : "No hay cámaras para mostrar"}
                description={isDemo ? "La fuente oficial no está disponible ahora mismo. No se muestran datos inventados." : hasFilters ? "Prueba a ampliar la búsqueda o limpia los filtros." : "No hay cámaras en el catálogo cargado en este momento."}
              />
            ) : (
              <>
                <ul className="max-h-[560px] divide-y divide-white/[0.06] overflow-y-auto scrollbar-thin">
                  {visibleList.map((camera) => {
                    const active = camera.id === selected?.id;
                    const fav = isFavorite(camera);
                    return (
                      <li key={camera.id} className={cn("relative transition-colors hover:bg-white/[0.03]", active && "bg-information/[0.06] shadow-[inset_2px_0_0_rgba(76,201,255,0.7)]") }>
                        <Link
                          href={buildHref({ camara: camera.id })}
                          className="flex items-start gap-3 px-4 py-3.5 pr-12 sm:px-5 sm:pr-12"
                          aria-current={active ? "true" : undefined}
                        >
                          <span className={cn(
                            "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border",
                            active ? "border-information/25 bg-information/10 text-information" : "border-white/[0.08] bg-white/[0.03] text-text-secondary",
                          )}>
                            <Camera className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-text-primary">{camera.name}</span>
                            <span className="mt-0.5 block text-xs text-text-secondary">{camera.road}{camera.province ? ` · ${camera.province}` : ""}{cameraPositionDetails(camera).length ? ` · ${cameraPositionDetails(camera).join(" · ")}` : ""}</span>
                            <span className="mt-2 flex flex-wrap items-center gap-2">
                              <CameraStatusBadge status={camera.status} />
                              {camera.imageUrl ? <span className="text-[10px] uppercase tracking-[0.08em] text-text-secondary/70">Imagen oficial</span> : <span className="text-[10px] uppercase tracking-[0.08em] text-text-secondary/50">Sin imagen</span>}
                            </span>
                          </span>
                        </Link>
                        <button
                          type="button"
                          onClick={() => toggleFavorite(camera)}
                          disabled={!favoritesLoaded}
                          className={cn("absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-50", fav ? "border-brand/30 bg-brand/10 text-brand" : "border-white/[0.08] bg-black/10 text-text-secondary hover:text-text-primary")}
                          aria-label={fav ? `Quitar ${camera.name} de favoritas` : `Guardar ${camera.name} en favoritas`}
                          aria-pressed={fav}
                          title={fav ? "Quitar de favoritas" : "Guardar en favoritas"}
                        >
                          <Star className={cn("h-4 w-4", fav && "fill-current")} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {filtered.length > visibleList.length && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] px-4 py-3 sm:px-5">
                    <p className="text-xs text-text-secondary">Mostrando {visibleList.length} de {filtered.length} cámaras con los filtros actuales; {total} en el catálogo.</p>
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((current) => Math.min(current + 100, filtered.length))}
                      className="rounded-lg border border-white/[0.10] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-white/[0.07]"
                    >
                      Cargar más cámaras
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* RIGHT: viewer */}
        <div className="space-y-5 xl:col-span-8">
          <div className="overflow-hidden rounded-3xl border border-white/[0.07] bg-surface/40 backdrop-blur-sm">
            {!selected ? (
              <div className="px-4 py-12 sm:px-5">
                <EmptyState
                  title="No hay cámaras para mostrar"
                  description={isDemo ? "Los datos no están disponibles y no hay fichas que mostrar." : "La fuente aún no ha publicado cámaras o los filtros excluyen todo el catálogo."}
                />
              </div>
            ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.06] px-5 py-4">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">Ficha de cámara</p>
                  <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-text-primary sm:text-2xl">{selected.name}</h2>
                  <p className="mt-1 text-sm text-text-secondary">
                    <span className="text-text-primary/80">{selected.road}</span>
                    {selected.province ? <> · {selected.province}</> : null}
                    {selected.region ? <> · {selected.region}</> : null}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleFavorite(selected)}
                    disabled={!favoritesLoaded}
                    className={cn("inline-flex h-9 items-center gap-2 rounded-xl border px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50", isFavorite(selected) ? "border-brand/30 bg-brand/10 text-brand" : "border-white/[0.10] bg-white/[0.03] text-text-secondary hover:bg-white/[0.06] hover:text-text-primary")}
                    aria-label={isFavorite(selected) ? `Quitar ${selected.name} de favoritas` : `Guardar ${selected.name} en favoritas`}
                    aria-pressed={isFavorite(selected)}
                    title={isFavorite(selected) ? "Quitar de favoritas" : "Guardar en favoritas"}
                  >
                    <Star className={cn("h-4 w-4", isFavorite(selected) && "fill-current")} aria-hidden="true" />
                    <span className="hidden sm:inline">{isFavorite(selected) ? "Guardada" : "Guardar"}</span>
                  </button>
                  <Link href={buildHref({ vista: "grid" })} className={cn("inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors", !isMosaic ? "border-information/30 bg-information/10 text-information" : "border-white/[0.10] bg-white/[0.03] text-text-secondary hover:bg-white/[0.06] hover:text-text-primary")} aria-label="Vista individual" aria-pressed={!isMosaic}>
                    <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <Link href={buildHref({ vista: "mosaic" })} className={cn("inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors", isMosaic ? "border-information/30 bg-information/10 text-information" : "border-white/[0.10] bg-white/[0.03] text-text-secondary hover:bg-white/[0.06] hover:text-text-primary")} aria-label="Vista mosaico" aria-pressed={isMosaic}>
                    <Grid2X2 className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </div>
              </div>

              {/* Controls */}
              <div className="flex flex-wrap items-center gap-3 border-b border-white/[0.06] px-5 py-3">
                {isMosaic && (
                  <label className="flex items-center gap-2 text-xs text-text-secondary">
                    <span>Mosaico</span>
                    <select aria-label="Tamaño del mosaico" value={mosaicSize} onChange={(e) => setMosaicSize(Number(e.target.value) as MosaicSize)} className="h-8 rounded-lg border border-white/[0.08] bg-black/20 px-2 text-xs text-text-primary">
                      {MOSAIC_SIZES.map((n) => (<option key={n} value={n}>{n} {n === 1 ? "cámara" : "cámaras"}</option>))}
                    </select>
                  </label>
                )}
                <label className="flex items-center gap-2 text-xs text-text-secondary">
                  <span>Auto-refresco</span>
                  <select aria-label="Intervalo de auto-refresco" value={autoRefreshSec} onChange={(e) => setAutoRefreshSec(Number(e.target.value) as RefreshInterval)} className="h-8 rounded-lg border border-white/[0.08] bg-black/20 px-2 text-xs text-text-primary">
                    {REFRESH_OPTIONS.map((opt) => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
                  </select>
                </label>
                <button type="button" onClick={manualRefresh} disabled={isRefreshing || isDemo} className="inline-flex h-8 items-center gap-2 rounded-lg border border-white/[0.10] bg-white/[0.03] px-3 text-xs font-medium text-text-primary transition-colors hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-50" aria-label="Actualizar imágenes">
                  <RefreshCw className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")} aria-hidden="true" />
                  {isRefreshing ? "Actualizando…" : "Actualizar"}
                </button>
                {!pageVisible && autoRefreshSec > 0 && !isDemo && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-warning"><Pause className="h-3.5 w-3.5" aria-hidden="true" />Pausado (pestaña en segundo plano)</span>
                )}
                {pageVisible && autoRefreshSec > 0 && !isDemo && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-text-secondary"><Play className="h-3.5 w-3.5" aria-hidden="true" />Auto cada {autoRefreshSec}s (solo visibles)</span>
                )}
                <span className="ml-auto text-[11px] text-text-secondary">Última consulta: {formatClock(selectedLastConsulted ?? (isMosaic ? mosaicItems.map(c => lastConsultedById[c.id]).find(Boolean) : undefined))}</span>
              </div>

              {!isMosaic ? (
                <div>
                  <div data-camera-id={selected.id} className="bg-black/30">
                    <CameraImage
                      src={selected.imageUrl}
                      alt={`Vista de la cámara ${selected.name}`}
                      variant={selected.demoVariant}
                      live={!isDemo}
                      eager
                      refreshToken={refreshTokens[selected.id] ?? 0}
                      onStatusChange={(st) => handleStatusChange(selected.id, st)}
                      className="aspect-[16/9] w-full"
                    />
                  </div>
                  <div className="grid gap-5 border-t border-white/[0.06] px-5 py-5 md:grid-cols-2">
                    <div className="space-y-4">
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-text-secondary">Ubicación</p>
                        <p className="mt-1.5 flex items-start gap-2 text-sm text-text-primary">
                          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-information" aria-hidden="true" />
                          <span>{selected.km ? `${selected.km} · ` : ""}{formatCameraDirection(selected.direction)}</span>
                        </p>
                        {(selected.province || selected.region) && <p className="mt-1 pl-6 text-xs text-text-secondary">{[selected.province, selected.region].filter(Boolean).join(" · ")}</p>}
                        {String((selected as { sourceId?: string }).sourceId ?? "").trim() === "163995" && (
                          <p className="mt-2 rounded-lg border border-white/[0.07] bg-black/15 px-3 py-2 text-[11px] leading-relaxed text-text-secondary">
                            Acceso segoviano (CL-601), no es una cámara del puerto de Navacerrada.
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-x-6 gap-y-3">
                        <div>
                          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-text-secondary">Estado (catálogo)</p>
                          <div className="mt-1.5"><CameraStatusBadge status={selected.status} /></div>
                          <p className="mt-1 text-[10px] text-text-secondary/70">Catálogo DGT; no es disponibilidad HTTP.</p>
                        </div>
                        <div>
                          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-text-secondary">Carga de imagen</p>
                          <p className="mt-1.5 text-sm text-text-primary">{statusLabel(selectedStatus)}</p>
                          <p className="mt-1 text-xs text-text-secondary/80">{selectedStatus === "ready" ? "La imagen se ha podido cargar en el navegador." : selectedStatus === "error" ? "La imagen no se ha podido cargar ahora mismo." : selectedStatus === "no-image" ? "No hay imagen publicada para esta cámara." : "Comprobando la carga de la imagen."}</p>
                          {selected.imageAvailability ? (
                            <p className="mt-1 text-xs text-text-secondary/80">
                              Comprobación de imagen: {selected.imageAvailability.status === "available" ? "disponible" : selected.imageAvailability.status === "unavailable" ? "no disponible" : selected.imageAvailability.status === "stale_check" ? "comprobación antigua" : "desconocida"}
                              {selected.imageAvailability.checkedAt ? ` (${formatDateTime(selected.imageAvailability.checkedAt)})` : ""}. No confirma captura reciente.
                            </p>
                          ) : (
                            <p className="mt-1 text-xs text-text-secondary/80">No hay una comprobación reciente de la imagen.</p>
                          )}
                        </div>
                      </div>
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-text-secondary">Última consulta (navegador)</p>
                        <p className="mt-1.5 text-sm text-text-primary">{formatClock(selectedLastConsulted)}</p>
                        <p className="mt-1 text-xs text-text-secondary/80">Hora de captura no confirmada por DGT.</p>
                      </div>
                    </div>
                    <div className="space-y-4">
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-text-secondary">Catálogo de cámara</p>
                        <div className="mt-2 space-y-1.5 text-[11px] text-text-secondary">
                          <p>Fuente: {formatSourceName(selected.source.name)}</p>
                          {selected.updatedAt ? <p>Información de catálogo observada: {formatDateTime(selected.updatedAt)}</p> : <p>Información de catálogo observada: sin fecha disponible</p>}
                          <p className="text-text-secondary/80">La actualización del catálogo no indica la hora de captura de la imagen.</p>
                        </div>
                      </div>
                      <div className="rounded-2xl border border-white/[0.06] bg-black/15 px-4 py-3 text-xs leading-relaxed text-text-secondary">
                        <span className="font-medium text-text-primary">Nota:</span> la imagen oficial se carga directamente desde la DGT; Nomecontroles no la almacena. Si no aparece, la fuente puede no estar publicándola. No es vídeo en directo y la hora de captura no está confirmada por DGT.
                      </div>
                      {selected.imageUrl && (
                        <a href={selected.imageUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-2 text-xs font-medium text-information hover:text-information/80">
                          Abrir imagen original <span aria-hidden>↗</span>
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 sm:p-5">
                  <p className="mb-4 text-sm text-text-secondary">Mosaico con las cámaras filtradas. Las imágenes se cargan directamente desde DGT; el auto-refresco solo actualiza las visibles.</p>
                  {filtered.length === 0 ? (
                    <EmptyState title={isDemo ? "Mosaico no disponible" : "No hay cámaras para el mosaico"} description={isDemo ? "La fuente oficial no está disponible en este momento." : "Ajusta los filtros o espera a la próxima lectura de la fuente."} />
                  ) : (
                    <div className={cn(
                      "grid gap-3",
                      mosaicSize === 1 && "grid-cols-1",
                      mosaicSize === 4 && "grid-cols-1 sm:grid-cols-2",
                      mosaicSize === 9 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
                      mosaicSize === 20 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4",
                    )}>
                      {mosaicItems.map((camera) => (
                        <div key={camera.id} data-camera-id={camera.id} className="group overflow-hidden rounded-2xl border border-white/[0.07] bg-black/20">
                          <CameraImage
                            src={camera.imageUrl}
                            alt={`Vista de la cámara ${camera.name}`}
                            variant={camera.demoVariant}
                            live={!isDemo}
                            refreshToken={refreshTokens[camera.id] ?? 0}
                            onStatusChange={(st) => handleStatusChange(camera.id, st)}
                            className="aspect-video w-full"
                          />
                          <div className="flex items-start justify-between gap-2 px-3 py-3">
                            <div className="min-w-0">
                              <Link href={buildHref({ camara: camera.id, vista: "grid" })} className="block truncate text-sm font-medium text-text-primary transition-colors group-hover:text-brand">
                                {camera.name}
                              </Link>
                              <p className="mt-0.5 truncate text-[11px] text-text-secondary">{camera.road}{camera.province ? ` · ${camera.province}` : ""}{cameraPositionDetails(camera).length ? ` · ${cameraPositionDetails(camera).join(" · ")}` : ""}</p>
                              <p className="mt-1 text-[10px] text-text-secondary/70">{statusLabel(statusById[camera.id])} · Consulta: {formatClock(lastConsultedById[camera.id])}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => toggleFavorite(camera)}
                                className={cn("inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors", isFavorite(camera) ? "border-brand/30 bg-brand/10 text-brand" : "border-white/[0.08] bg-black/10 text-text-secondary hover:text-text-primary")}
                                aria-label={isFavorite(camera) ? `Quitar ${camera.name} de favoritas` : `Guardar ${camera.name} en favoritas`}
                                aria-pressed={isFavorite(camera)}
                                title={isFavorite(camera) ? "Quitar de favoritas" : "Guardar en favoritas"}
                              >
                                <Star className={cn("h-3.5 w-3.5", isFavorite(camera) && "fill-current")} aria-hidden="true" />
                              </button>
                              <span className={cn(
                                "h-2 w-2 shrink-0 rounded-full",
                                (statusById[camera.id] === "ready" || (!statusById[camera.id] && camera.imageUrl)) ? "bg-success" :
                                statusById[camera.id] === "error" || statusById[camera.id] === "no-image" ? "bg-critical" :
                                statusById[camera.id] === "loading" ? "bg-warning" : "bg-text-secondary/60",
                              )} aria-label={statusLabel(statusById[camera.id])} />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {filtered.length > mosaicSize && (
                    <p className="mt-3 text-xs text-text-secondary">Mostrando {Math.min(mosaicSize, filtered.length)} de {filtered.length} cámaras en el mosaico. Ajusta filtros o tamaño para ver otras.</p>
                  )}
                </div>
              )}
            </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
