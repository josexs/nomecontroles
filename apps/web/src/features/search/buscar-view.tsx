"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Camera as CameraIcon, Gauge, MapPin, Search, X } from "lucide-react";
import { Panel, PanelHeader, EmptyState } from "@/components/ui/panel";
import { SeverityBadge, CameraStatusBadge, FreshnessLabel } from "@/components/ui/status";
import { cn, formatCameraDirection, formatCategory, formatKilometerText, formatSpeedLimit, humanizeIncidentDescription } from "@/lib/utils";
import { cameraPositionDetails } from "@/lib/cameras";
import {
  hasSearchGeometry,
  resultDetailHref,
  resultMapHref,
  searchAll,
  mergeSearchResults,
  useDebouncedValue,
  type GlobalSearchResults,
  type SearchCategory,
} from "@/lib/global-search";
import { formatSpeedControlKind } from "@/lib/speed-controls";
import type { Camera, Incident, SpeedControl } from "@/types/traffic";
import { formatDateTime } from "@/lib/date";

const CATEGORY_META: Record<SearchCategory, { title: string; description: string }> = {
  incidents: { title: "Incidencias", description: "Tráfico en tiempo real (DGT)." },
  cameras: { title: "Cámaras", description: "Catálogo DGT con imagen directa." },
  speedControls: { title: "Radares y tramos de velocidad", description: "Radares fijos y tramos de vigilancia publicados por la DGT." },
};
const SEARCH_PAGE_SIZE = 10;

function formatDate(value: string | null | undefined): string {
  return formatDateTime(value);
}

function SectionShell({
  category,
  count,
  total,
  children,
  action,
}: {
  category: SearchCategory;
  count: number;
  total: number;
  children: React.ReactNode;
  action?: { label: string; href: string };
}) {
  const meta = CATEGORY_META[category];
  return (
    <Panel>
      <PanelHeader
        title={`${meta.title} (${count}${total > count ? ` de ${total}` : ""})`}
        description={meta.description}
        action={action}
      />
      {children}
    </Panel>
  );
}

function IncidentRow({ incident }: { incident: Incident }) {
  const withGeo = hasSearchGeometry(incident);
  return (
    <div className="px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-sm font-medium text-text-primary">
          <Link href={resultDetailHref("incidents", incident.id)} className="hover:text-brand">
            {humanizeIncidentDescription(incident.title)}
          </Link>
        </p>
        <SeverityBadge severity={incident.severity} />
      </div>
      <p className="mt-0.5 text-xs text-text-secondary">
        {incident.road} · {formatCategory(incident.category)} · {formatKilometerText(incident.province || incident.location || "Ubicación no disponible")}
        {incident.direction ? ` · ${formatCameraDirection(incident.direction)}` : ""}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
        <FreshnessLabel freshness={incident.freshness} updatedAt={incident.observedAt ?? ""} sourceName={incident.source.name} />
        {withGeo && (
          <Link href={resultMapHref(incident.id)} className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-soft">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" /> Ver en mapa
          </Link>
        )}
      </div>
    </div>
  );
}

function CameraRow({ camera }: { camera: Camera }) {
  const withGeo = hasSearchGeometry(camera);
  return (
    <div className="px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-sm font-medium text-text-primary">
          <Link href={resultDetailHref("cameras", camera.id)} className="hover:text-brand">
            {camera.name}
          </Link>
        </p>
        <CameraStatusBadge status={camera.status} />
      </div>
      <p className="mt-0.5 text-xs text-text-secondary">{camera.road} · {camera.province || "Provincia no indicada"}{cameraPositionDetails(camera).length ? ` · ${cameraPositionDetails(camera).join(" · ")}` : ""}</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
        <span>Observada: {formatDate(camera.observedAt)}</span>
        {withGeo && (
          <Link href={resultMapHref(camera.id)} className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-soft">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" /> Ver en mapa
          </Link>
        )}
      </div>
    </div>
  );
}

function SpeedControlRow({ control }: { control: SpeedControl }) {
  const withGeo = hasSearchGeometry(control);
  return (
    <div className="px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-sm font-medium text-text-primary">
          <Link href={resultDetailHref("speedControls", control.id)} className="hover:text-brand">
            {formatKilometerText(control.name)}
          </Link>
        </p>
        <span className="shrink-0 rounded-md border border-border bg-surface-raised px-2 py-1 text-[11px] text-text-secondary">
          {formatSpeedControlKind(control.kind)}
        </span>
      </div>
      <p className="mt-0.5 text-xs text-text-secondary">{control.road} · {control.province || "Provincia no indicada"}{control.direction ? ` · ${formatCameraDirection(control.direction)}` : ""} · {formatSpeedLimit(control.speedLimitKmh)}</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
        <FreshnessLabel freshness={control.freshness} updatedAt={control.observedAt ?? ""} sourceName={control.source.name} />
        {withGeo && (
          <Link href={resultMapHref(control.id)} className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-soft">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" /> Ver en mapa
          </Link>
        )}
      </div>
    </div>
  );
}

export function BuscarView({ initialQuery }: { initialQuery: string }) {
  const [input, setInput] = useState(initialQuery);
  const debounced = useDebouncedValue(input, 300);
  const q = debounced.trim();
  const [results, setResults] = useState<GlobalSearchResults | null>(null);
  const [searching, setSearching] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [nextOffset, setNextOffset] = useState(SEARCH_PAGE_SIZE);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const loadMoreControllerRef = useRef<AbortController | null>(null);

  // Keep the input in sync when arriving from the header search (?q=…).
  useEffect(() => {
    setInput(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    loadMoreControllerRef.current?.abort();
    setLoadingMore(false);
    setLoadMoreError(null);
    setNextOffset(SEARCH_PAGE_SIZE);
    if (!q) {
      setResults(null);
      setSearching(false);
      setGlobalError(null);
      return;
    }
    const ctrl = new AbortController();
    setResults(null);
    setSearching(true);
    setGlobalError(null);
    searchAll(q, ctrl.signal, SEARCH_PAGE_SIZE, 0)
      .then((res) => {
        setResults(res);
        setSearching(false);
      })
      .catch((err) => {
        // Aborted keystrokes are superseded searches, never errors.
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (ctrl.signal.aborted) return;
        setGlobalError("No se pudieron consultar los catálogos. Inténtalo de nuevo.");
        setSearching(false);
      });
    return () => {
      ctrl.abort();
      loadMoreControllerRef.current?.abort();
    };
  }, [q]);

  const failed = results
    ? (["incidents", "cameras", "speedControls"] as const).filter((c) => results[c].mode !== "live")
    : [];
  const succeeded = results
    ? (["incidents", "cameras", "speedControls"] as const).filter((c) => results[c].mode === "live")
    : [];
  const totalHits = results ? succeeded.reduce((n, c) => n + results[c].items.length, 0) : 0;
  const totalFound = results ? succeeded.reduce((n, c) => n + (results[c].total || 0), 0) : 0;
  const canLoadMore = results ? (["incidents", "cameras", "speedControls"] as const).some((c) => results[c].mode === "live" && results[c].hasMore) : false;

  const loadMore = async () => {
    if (!results || loadingMore || !canLoadMore) return;
    const controller = new AbortController();
    loadMoreControllerRef.current = controller;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const page = await searchAll(q, controller.signal, SEARCH_PAGE_SIZE, nextOffset);
      if (controller.signal.aborted) return;
      const failedPage = (["incidents", "cameras", "speedControls"] as const).some((c) => page[c].mode !== "live");
      setResults((current) => current ? mergeSearchResults(current, page, q) : page);
      if (failedPage) {
        setLoadMoreError("No se pudo cargar el siguiente bloque de todas las categorías; los resultados ya mostrados se mantienen.");
      } else {
        setNextOffset((offset) => offset + SEARCH_PAGE_SIZE);
      }
    } catch {
      if (!controller.signal.aborted) setLoadMoreError("No se pudo cargar el siguiente bloque. Inténtalo de nuevo.");
    } finally {
      if (loadMoreControllerRef.current === controller) {
        loadMoreControllerRef.current = null;
        setLoadingMore(false);
      }
    }
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">Búsqueda global</p>
        <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">
          Buscar en Nomecontroles
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
          Incidencias, cámaras y radares/tramos publicados oficialmente. La búsqueda muestra los datos recibidos de las fuentes oficiales.
        </p>
      </div>

      <form action="/buscar" method="get" role="search" className="flex gap-2">
        <label htmlFor="buscar-q" className="sr-only">Buscar incidencias, cámaras o controles</label>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
          <input
            id="buscar-q"
            name="q"
            type="search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ej. A-6, Zaragoza, túnel…"
            autoComplete="off"
            className="h-11 w-full rounded-lg border border-border bg-surface/70 py-2 pl-9 pr-9 text-sm text-text-primary placeholder:text-text-secondary/80 focus:border-brand/60 focus:bg-surface focus:outline-none"
          />
          {input && (
            <button
              type="button"
              onClick={() => setInput("")}
              aria-label="Limpiar búsqueda"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-text-secondary hover:text-text-primary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <button type="submit" className="inline-flex h-11 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-[#11161C] transition-colors hover:bg-brand-soft">
          Buscar
        </button>
      </form>

      {!q ? (
        <Panel>
          <EmptyState
            title="Escribe para buscar"
            description="Busca por carretera (A-6, Z-40), provincia, localidad o palabra del título. Los resultados se agrupan por categoría con enlace a su detalle."
          />
        </Panel>
      ) : searching && !results ? (
        <Panel>
          <div className="space-y-3 p-4 sm:p-5" role="status" aria-label="Buscando">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-surface-raised/60" />
            ))}
            <p className="text-xs text-text-secondary">Buscando «{q}» en incidencias, cámaras y controles…</p>
          </div>
        </Panel>
      ) : globalError ? (
        <div className="rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">{globalError}</div>
      ) : results ? (
        <>
          {failed.length === 3 ? (
            <div className="rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">Ninguna categoría respondió. Inténtalo de nuevo más tarde.</div>
          ) : (
            <>
              {failed.length > 0 && (
                <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary" role="status">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                  <span>
                    No se pudo consultar: {failed.map((c) => CATEGORY_META[c].title).join(", ")}. Se muestran solo las categorías disponibles.
                  </span>
                </div>
              )}
              <p className="text-xs text-text-secondary" role="status">
                {totalHits === 0
                  ? `Sin resultados para «${q}». Prueba con una carretera (A-6), una provincia o una palabra del título.`
                  : `Mostrando ${totalHits} resultado${totalHits === 1 ? "" : "s"} en esta vista${totalFound > totalHits ? ` (de ${totalFound} encontrados en total)` : ""} para «${q}»${searching ? " (actualizando…)" : ""}. Los totales por categoría se indican en cada bloque; los registros indistinguibles de la fuente se agrupan al mostrarlos.`}
              </p>

              {results.incidents.mode === "live" && (
                <SectionShell category="incidents" count={results.incidents.items.length} total={results.incidents.total} action={{ label: "Ver listado", href: "/incidencias" }}>
                  {results.incidents.items.length === 0 ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Sin incidencias para este texto.</p>
                  ) : (
                    <div className="divide-y divide-border">
                      {results.incidents.items.map((incident) => <IncidentRow key={incident.id} incident={incident} />)}
                    </div>
                  )}
                </SectionShell>
              )}

              {results.cameras.mode === "live" && (
                <SectionShell category="cameras" count={results.cameras.items.length} total={results.cameras.total} action={{ label: "Ver en cámaras", href: `/camaras?q=${encodeURIComponent(q)}` }}>
                  {results.cameras.items.length === 0 ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Sin cámaras para este texto.</p>
                  ) : (
                    <div className="divide-y divide-border">
                      {results.cameras.items.map((camera) => <CameraRow key={camera.id} camera={camera} />)}
                    </div>
                  )}
                </SectionShell>
              )}

              {results.speedControls.mode === "live" && (
                <SectionShell category="speedControls" count={results.speedControls.items.length} total={results.speedControls.total} action={{ label: "Ver en controles", href: `/controles?q=${encodeURIComponent(q)}` }}>
                  {results.speedControls.items.length === 0 ? (
                    <p className="px-4 py-4 text-sm text-text-secondary sm:px-5">Sin radares ni tramos de velocidad media para este texto.</p>
                  ) : (
                    <div className="divide-y divide-border">
                      {results.speedControls.items.map((control) => <SpeedControlRow key={control.id} control={control} />)}
                    </div>
                  )}
                </SectionShell>
              )}
              {loadMoreError && <p className="text-sm text-warning" role="status">{loadMoreError}</p>}
              {canLoadMore && (
                <div className="flex flex-wrap items-center justify-center gap-3 py-2">
                  <button
                    type="button"
                    onClick={loadMore}
                    disabled={loadingMore}
                    className="rounded-lg border border-white/[0.10] bg-white/[0.03] px-4 py-2 text-sm font-medium text-text-primary hover:bg-white/[0.07] disabled:cursor-wait disabled:opacity-60"
                  >
                    {loadingMore ? "Cargando resultados…" : `Cargar ${SEARCH_PAGE_SIZE} resultados más por categoría`}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      ) : null}

      <p className="pb-2 text-center text-xs text-text-secondary">
        La búsqueda consulta los catálogos oficiales (DGT) con el texto exacto que escribes. Cataluña y País Vasco pueden quedar fuera de los datos publicados, según la fuente.
      </p>
    </div>
  );
}

export function SearchResultIcon({ category }: { category: SearchCategory }) {
  const cls = "h-4 w-4 shrink-0";
  if (category === "incidents") return <AlertTriangle className={cn(cls, "text-brand")} aria-hidden="true" />;
  if (category === "cameras") return <CameraIcon className={cn(cls, "text-information")} aria-hidden="true" />;
  return <Gauge className={cn(cls, "text-[#A78BFA]")} aria-hidden="true" />;
}
