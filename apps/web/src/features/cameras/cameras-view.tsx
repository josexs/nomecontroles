import Link from "next/link";
import { Camera, Filter, Grid2X2, LayoutGrid, MapPin, Clock, ShieldCheck, AlertTriangle } from "lucide-react";
import { Panel, PanelHeader, EmptyState } from "@/components/ui/panel";
import { DemoDataBanner, CameraStatusBadge, FreshnessLabel } from "@/components/ui/status";
import { cn, formatCameraStatus, formatCameraDirection } from "@/lib/utils";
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

function matchesQuery(camera: CameraType, q: string) {
  if (!q) return true;
  const hay = `${camera.name} ${camera.road} ${camera.province ?? ""} ${camera.direction ?? ""}`.toLowerCase();
  return hay.includes(q.toLowerCase());
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" });
}

function CameraPlaceholder({ variant, live, className }: { variant?: CameraType["demoVariant"]; live?: boolean; className?: string }) {
  // Decorative placeholder (no real camera image). Live cameras render a
  // neutral variant: images are never hotlinked (use not validated).
  const palettes: Record<string, { a: string; b: string; c: string }> = {
    highway: { a: "#16202B", b: "#223041", c: "#2E4055" },
    urban: { a: "#151C24", b: "#24303D", c: "#3A4552" },
    coast: { a: "#13202A", b: "#1E3342", c: "#2F4A5C" },
    mountain: { a: "#171D24", b: "#2A313B", c: "#3F4A56" },
    interchange: { a: "#161D27", b: "#253140", c: "#34465A" },
    neutral: { a: "#141A22", b: "#1E2630", c: "#2A3441" },
  };
  const p = palettes[variant ?? "neutral"] ?? palettes["neutral"];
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
        <div className="rounded-md border border-border/70 bg-[#0F141A]/80 px-3 py-2 text-center backdrop-blur-sm">
          <Camera className="mx-auto h-5 w-5 text-text-secondary" aria-hidden="true" />
          <p className="mt-1 text-[11px] font-medium text-text-secondary">{live ? "Imagen no disponible" : "Imagen de ejemplo"}</p>
          <p className="text-[10px] text-text-secondary/80">{live ? "Uso no validado" : "Sin señal real"}</p>
        </div>
      </div>
      <div className="absolute left-3 top-3 rounded bg-[#0F141A]/85 px-2 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-text-secondary">
        {live ? "Sin imagen" : "DEMO"}
      </div>
    </div>
  );
}

export function CamerasView({ query, road, status, selectedId, view, cameras, total, mode, error, sourceStatus }: CamerasViewProps) {
  const isDemo = mode === "demo-fallback";
  const primarySource = sourceStatus.find((s) => s.sourceKey === "dgt_cameras_v37") ?? sourceStatus[0];
  const roads = Array.from(new Set(cameras.map((c) => c.road))).sort();
  const statuses = ["available", "unavailable", "unknown"] as const;

  const filtered = cameras.filter((camera) => {
    if (!matchesQuery(camera, query)) return false;
    if (road && camera.road !== road) return false;
    if (status && camera.status !== status) return false;
    return true;
  });

  const selected = cameras.find((c) => c.id === selectedId) ?? filtered[0] ?? cameras[0];
  const isMosaic = view === "mosaic";

  // The full catalog is needed for the road dropdown and counts, but
  // rendering ~2000 rows at once stalls the browser. Show the first
  // chunk and ask for narrower filters instead of silent truncation.
  const maxListRows = 100;
  const visible = filtered.slice(0, maxListRows);

  const buildHref = (overrides: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    const next = { q: query, road, status, camara: selectedId, vista: view, ...overrides };
    for (const [k, v] of Object.entries(next)) {
      if (v) params.set(k, v);
    }
    const qs = params.toString();
    return `/camaras${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">Red de cámaras</p>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">
            Cámaras de tráfico
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
            {isDemo
              ? "Explora el catálogo de cámaras por carretera, provincia o estado. La conexión a imágenes reales se activará solo con fuentes validadas y permisos confirmados."
              : "Catálogo de cámaras DGT (metadatos normalizados vía backend). Las imágenes no se muestran: su redistribución no está validada."}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-text-secondary">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {isDemo ? (
              <>Catálogo de demostración</>
            ) : primarySource?.lastSuccessAt ? (
              <>Última lectura fuente: {formatDate(primarySource.lastSuccessAt)}</>
            ) : (
              <>Estado de fuente: sin lectura registrada</>
            )}
          </span>
        </div>
      </div>

      {isDemo ? (
        <DemoDataBanner message="Backend no disponible. Se muestran fichas de demostración claramente identificadas. No representan cámaras reales en vivo." />
      ) : (
        <div className="flex items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          <span>
            <span className="font-medium text-text-primary">Fuente conectada (desarrollo):</span>{" "}
            DGT DATEX2 v3.7 vía backend. {total} cámaras en catálogo. Imágenes desactivadas (uso no validado).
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
                description={
                  isDemo
                    ? "Prueba a ampliar la búsqueda o limpia los filtros para ver el catálogo de demostración."
                    : "Prueba a ampliar la búsqueda o limpia los filtros. Si la fuente aún no publica cámaras, el catálogo estará vacío."
                }
              />
            ) : (
              <>
              <ul className="max-h-[520px] divide-y divide-border overflow-y-auto scrollbar-thin">
                {visible.map((camera) => {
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
              {filtered.length > visible.length && (
                <p className="border-t border-border px-4 py-2.5 text-xs text-text-secondary sm:px-5">
                  Mostrando {visible.length} de {filtered.length} cámaras en la vista. Afina los filtros para ver el resto.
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

            {!isMosaic ? (
              <div>
                <CameraPlaceholder variant={selected.demoVariant} live={!isDemo} className="aspect-video w-full" />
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
                      <span className="font-medium text-text-primary">Nota:</span>{" "}
                      {isDemo
                        ? "esta ficha muestra la estructura prevista. La imagen real solo se mostrará cuando exista una fuente autorizada."
                        : "metadatos reales DGT. La imagen no se muestra: su redistribución no está validada."}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 sm:p-5">
                <p className="mb-4 text-sm text-text-secondary">
                  {isDemo
                    ? "Mosaico de ejemplo con las cámaras filtradas. Preparado para mostrar varias fuentes a la vez."
                    : "Mosaico con las cámaras filtradas (metadatos reales, sin imágenes)."}
                </p>
                {filtered.length === 0 ? (
                  <EmptyState
                    title="No hay cámaras para el mosaico"
                    description={
                      isDemo
                        ? "Ajusta los filtros para ver cámaras de ejemplo."
                        : "Ajusta los filtros o espera a la próxima lectura de la fuente."
                    }
                  />
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {filtered.slice(0, 6).map((camera) => (
                      <Link
                        key={camera.id}
                        href={buildHref({ camara: camera.id, vista: "grid" })}
                        className="group overflow-hidden rounded-lg border border-border bg-background/30 hover:border-[#3a4552]"
                      >
                        <CameraPlaceholder variant={camera.demoVariant} live={!isDemo} className="aspect-video w-full" />
                        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-text-primary group-hover:text-brand">{camera.name}</p>
                            <p className="text-[11px] text-text-secondary">{camera.road} · {camera.updatedAt}</p>
                          </div>
                          <span className={cn(
                            "h-2 w-2 shrink-0 rounded-full",
                            camera.status === "available" ? "bg-success" : camera.status === "unavailable" ? "bg-critical" : "bg-text-secondary",
                          )} aria-label={formatCameraStatus(camera.status)} />
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
                {filtered.length > 6 && (
                  <p className="mt-3 text-xs text-text-secondary">
                    Mostrando 6 de {filtered.length} cámaras en el mosaico{isDemo ? " de demostración" : ""}.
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
