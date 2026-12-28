/** @vitest-environment jsdom */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CamerasView } from "@/features/cameras/cameras-view";
import type { Camera } from "@/types/traffic";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={typeof href === "string" ? href : "#"} {...rest}>
      {children}
    </a>
  ),
}));

function cam(i: number): Camera {
  return {
    id: `dgtcam:${i}`,
    sourceId: String(i),
    name: `Camara ${i}`,
    road: "A-6",
    province: "Madrid",
    direction: "increasing",
    status: "unknown",
    imageUrl: `https://etraffic.dgt.es/camarasEtraffic/${i}.jpg`,
    source: { name: "DGT", kind: "official", url: "https://nap.dgt.es" },
    freshness: "live",
    updatedAt: "2026-12-15T22:00:00Z",
    observedAt: "2026-12-15T22:00:00Z",
  } as unknown as Camera;
}

const baseProps = {
  query: "",
  road: "",
  status: "",
  selectedId: "dgtcam:1",
  view: "mosaic",
  total: 25,
  mode: "live" as const,
  error: undefined,
  sourceStatus: [],
};

type IOEntry = { target: Element; isIntersecting: boolean };
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  callback: (entries: IOEntry[]) => void;
  observed: Element[] = [];
  disconnected = false;
  constructor(cb: (entries: IOEntry[]) => void) {
    this.callback = cb;
    FakeIntersectionObserver.instances.push(this);
  }
  observe(el: Element) { this.observed.push(el); }
  unobserve() {}
  disconnect() { this.disconnected = true; }
  trigger(entries: IOEntry[]) { this.callback(entries); }
}

function setupIO() {
  FakeIntersectionObserver.instances = [];
  // @ts-expect-error test mock
  global.IntersectionObserver = FakeIntersectionObserver;
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

function getImgSrcByAlt(alt: string): string | undefined {
  const img = screen.getByRole("img", { name: alt }) as HTMLImageElement;
  return img.getAttribute("src") ?? undefined;
}

describe("CamerasView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setupIO();
    setVisibility("visible");
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("changes mosaic size (1/4/9/20) and renders only needed images", () => {
    render(<CamerasView {...baseProps} cameras={Array.from({ length: 25 }, (_, i) => cam(i + 1))} />);
    // default 4
    expect(screen.getAllByRole("img").length).toBe(4);
    fireEvent.change(screen.getByLabelText("Tamaño del mosaico"), { target: { value: "9" } });
    expect(screen.getAllByRole("img").length).toBe(9);
    fireEvent.change(screen.getByLabelText("Tamaño del mosaico"), { target: { value: "1" } });
    expect(screen.getAllByRole("img").length).toBe(1);
    fireEvent.change(screen.getByLabelText("Tamaño del mosaico"), { target: { value: "20" } });
    expect(screen.getAllByRole("img").length).toBe(20);
  });

  it("keeps filter selection in the form and renders filtered camera name", () => {
    render(<CamerasView {...baseProps} query="Camara 2" cameras={[cam(1), cam(2), cam(3)]} />);
    expect(screen.getByDisplayValue("Camara 2")).toBeInTheDocument();
    expect(screen.getAllByText("Camara 2").length).toBeGreaterThan(0);
    // non-matching not shown in list items
    expect(screen.queryByRole("link", { name: /Camara 3/ })).not.toBeInTheDocument();
  });

  it("keeps pending filter edits when the selected camera or view changes", () => {
    const cameras = [cam(1), cam(2), cam(3)];
    const { rerender } = render(<CamerasView {...baseProps} cameras={cameras} selectedId="dgtcam:1" view="mosaic" />);
    fireEvent.change(screen.getByLabelText("Búsqueda"), { target: { value: "M-601" } });

    rerender(<CamerasView {...baseProps} cameras={cameras} selectedId="dgtcam:2" view="grid" />);

    expect(screen.getByLabelText("Búsqueda")).toHaveValue("M-601");
    expect(document.querySelector('input[name="camara"]')).toHaveValue("dgtcam:2");
    expect(document.querySelector('input[name="vista"]')).toHaveValue("grid");
  });

  it("loads more cameras without dropping the active road filter", () => {
    const cameras = Array.from({ length: 240 }, (_, i) => ({
      ...cam(i + 1),
      road: i < 120 ? "A-6" : "A-1",
    }));
    render(<CamerasView {...baseProps} cameras={cameras} total={240} road="A-6" view="grid" />);

    expect(screen.getByText("Mostrando 100 de 120 cámaras con los filtros actuales; 240 en el catálogo.")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Camara \d+/ })).toHaveLength(100);
    fireEvent.click(screen.getByRole("button", { name: "Cargar más cámaras" }));
    expect(screen.getAllByRole("link", { name: /Camara \d+/ })).toHaveLength(120);
    expect(screen.queryByRole("button", { name: "Cargar más cámaras" })).not.toBeInTheDocument();
  });

  it("manual refresh updates visible camera images with cache-bust token", async () => {
    render(<CamerasView {...baseProps} cameras={[cam(1), cam(2), cam(3), cam(4)]} />);
    const before = getImgSrcByAlt("Vista de la cámara Camara 1");
    expect(before).not.toContain("_r=");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Actualizar imágenes" }));
    });
    const after = getImgSrcByAlt("Vista de la cámara Camara 1");
    expect(after).toContain("_r=1");
  });

  it("auto-refresh uses selected interval and stops when disabled", async () => {
    render(<CamerasView {...baseProps} cameras={[cam(1), cam(2), cam(3), cam(4)]} />);
    // default 120s
    await act(async () => { vi.advanceTimersByTime(120_000); });
    expect(getImgSrcByAlt("Vista de la cámara Camara 1")).toContain("_r=1");

    // disable
    fireEvent.change(screen.getByLabelText("Intervalo de auto-refresco"), { target: { value: "0" } });
    await act(async () => { vi.advanceTimersByTime(300_000); });
    expect(getImgSrcByAlt("Vista de la cámara Camara 1")).toContain("_r=1"); // no new refresh
  });

  it("pauses auto-refresh when hidden and resumes when visible", async () => {
    render(<CamerasView {...baseProps} cameras={[cam(1), cam(2), cam(3), cam(4)]} />);
    await act(async () => { setVisibility("hidden"); });
    await act(async () => { vi.advanceTimersByTime(240_000); });
    expect(getImgSrcByAlt("Vista de la cámara Camara 1")).not.toContain("_r=");

    await act(async () => { setVisibility("visible"); });
    await act(async () => { vi.advanceTimersByTime(120_000); });
    expect(getImgSrcByAlt("Vista de la cámara Camara 1")).toContain("_r=1");
  });

  it("refreshes only visible mosaic images when observer reports visibility", async () => {
    render(<CamerasView {...baseProps} cameras={[cam(1), cam(2), cam(3), cam(4)]} />);
    const io = FakeIntersectionObserver.instances.at(-1)!;
    const nodes = io.observed;
    // mark only cam 1 visible
    const cam1Node = nodes.find((n) => (n as HTMLElement).dataset.cameraId === "dgtcam:1")!;
    const cam2Node = nodes.find((n) => (n as HTMLElement).dataset.cameraId === "dgtcam:2")!;
    act(() => {
      io.trigger([
        { target: cam1Node, isIntersecting: true },
        { target: cam2Node, isIntersecting: false },
      ]);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Actualizar imágenes" }));
    });

    expect(getImgSrcByAlt("Vista de la cámara Camara 1")).toContain("_r=1");
    expect(getImgSrcByAlt("Vista de la cámara Camara 2")).not.toContain("_r=");
  });

  it("does not overlap refreshes while one is in flight", async () => {
    render(<CamerasView {...baseProps} cameras={Array.from({ length: 9 }, (_, i) => cam(i + 1))} />);
    fireEvent.change(screen.getByLabelText("Tamaño del mosaico"), { target: { value: "9" } });
    const btn = screen.getByRole("button", { name: "Actualizar imágenes" });
    await act(async () => { fireEvent.click(btn); });
    // while refreshing (staggered batches), button is disabled
    expect(screen.getByRole("button", { name: "Actualizar imágenes" })).toBeDisabled();
    // clicking again should not bump token further (still _r=1 for first batch)
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Actualizar imágenes" })); });
    expect(getImgSrcByAlt("Vista de la cámara Camara 1")).toContain("_r=1");
  });

  it("limits concurrency by staggering batches (max 4 per batch)", async () => {
    render(<CamerasView {...baseProps} cameras={Array.from({ length: 9 }, (_, i) => cam(i + 1))} />);
    fireEvent.change(screen.getByLabelText("Tamaño del mosaico"), { target: { value: "9" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Actualizar imágenes" }));
    });
    // first batch of 4 refreshed immediately
    expect(getImgSrcByAlt("Vista de la cámara Camara 1")).toContain("_r=1");
    expect(getImgSrcByAlt("Vista de la cámara Camara 4")).toContain("_r=1");
    // 5th not yet (staggered 250ms)
    expect(getImgSrcByAlt("Vista de la cámara Camara 5")).not.toContain("_r=1");

    await act(async () => { vi.advanceTimersByTime(250); });
    expect(getImgSrcByAlt("Vista de la cámara Camara 5")).toContain("_r=1");
    expect(getImgSrcByAlt("Vista de la cámara Camara 9")).not.toContain("_r=1");

    await act(async () => { vi.advanceTimersByTime(250); });
    expect(getImgSrcByAlt("Vista de la cámara Camara 9")).toContain("_r=1");
  });

  it("cleans up timers and observer on unmount", async () => {
    const { unmount } = render(<CamerasView {...baseProps} cameras={[cam(1), cam(2), cam(3), cam(4)]} />);
    const io = FakeIntersectionObserver.instances.at(-1)!;
    unmount();
    expect(io.disconnected).toBe(true);
    // advancing time should not throw or cause updates
    await act(async () => { vi.advanceTimersByTime(500_000); });
  });

  it("stops staggered refresh batches when tab becomes hidden mid-refresh", async () => {
    render(<CamerasView {...baseProps} cameras={Array.from({ length: 9 }, (_, i) => cam(i + 1))} />);
    fireEvent.change(screen.getByLabelText("Tamaño del mosaico"), { target: { value: "9" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Actualizar imágenes" }));
    });
    // first batch applied
    expect(getImgSrcByAlt("Vista de la cámara Camara 1")).toContain("_r=1");
    expect(getImgSrcByAlt("Vista de la cámara Camara 5")).not.toContain("_r=1");

    // hide tab before next staggered batch
    await act(async () => { setVisibility("hidden"); });
    await act(async () => { vi.advanceTimersByTime(1000); });

    // remaining batches must NOT have been applied while hidden
    expect(getImgSrcByAlt("Vista de la cámara Camara 5")).not.toContain("_r=1");
    expect(getImgSrcByAlt("Vista de la cámara Camara 9")).not.toContain("_r=1");
  });

  it("clears stale visibility IDs when observer is rebuilt (filters/mosaic change)", async () => {
    render(<CamerasView {...baseProps} cameras={[cam(1), cam(2), cam(3), cam(4)]} />);
    const io1 = FakeIntersectionObserver.instances.at(-1)!;
    const cam4Node = io1.observed.find((n) => (n as HTMLElement).dataset.cameraId === "dgtcam:4")!;
    act(() => { io1.trigger([{ target: cam4Node, isIntersecting: true }]); });

    // Change to size 1 (rebuilds observer; cam4 no longer rendered)
    fireEvent.change(screen.getByLabelText("Tamaño del mosaico"), { target: { value: "1" } });
    const io2 = FakeIntersectionObserver.instances.at(-1)!;
    // mark only cam1 visible in new observer
    const cam1Node = io2.observed.find((n) => (n as HTMLElement).dataset.cameraId === "dgtcam:1")!;
    act(() => { io2.trigger([{ target: cam1Node, isIntersecting: true }]); });

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Actualizar imágenes" })); });

    expect(getImgSrcByAlt("Vista de la cámara Camara 1")).toContain("_r=1");
    // cam4 is no longer rendered at all; ensure no stale refresh happened by checking it's absent
    expect(screen.queryByAltText("Vista de la cámara Camara 4")).not.toBeInTheDocument();
  });
});

describe("CamerasView geographic zones", () => {
  beforeEach(() => {
    localStorage.clear();
  });
  beforeEach(() => {
    vi.useFakeTimers();
    setupIO();
    setVisibility("visible");
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function zoneCam(sourceId: string, road: string, province: string, name = `Cam ${sourceId}`): Camera {
    return {
      ...cam(Number(sourceId.replace(/\D/g, "").slice(-3)) || 1),
      id: `dgtcam:${sourceId}`,
      sourceId,
      name,
      road,
      province,
      roadDestination: "MADRID",
    } as unknown as Camera;
  }

  const zoneCameras = [
    zoneCam("161041", "M-601", "MADRID", "Puerto Navacerrada"),
    zoneCam("163996", "CL-601", "SEGOVIA", "Puerto CL-601"),
    zoneCam("161042", "SG-615", "SEGOVIA", "Cotos"),
    zoneCam("163994", "M-601", "MADRID", "Acceso M-601"),
    zoneCam("168411", "M-601", "MADRID", "Acceso M-601 12.7"),
    zoneCam("999001", "A-6", "MADRID", "Fuera de zona"),
  ];

  it("filters by selected zone and keeps zone in generated links", () => {
    render(
      <CamerasView
        {...baseProps}
        view="grid"
        zone="cotos-puerto"
        selectedId="dgtcam:161042"
        cameras={zoneCameras}
        total={zoneCameras.length}
      />,
    );

    expect(screen.getByDisplayValue("Puerto de Cotos")).toBeInTheDocument();
    expect(screen.getAllByText("Cotos").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Fuera de zona/ })).not.toBeInTheDocument();

    const cotosLinks = screen.getAllByRole("link", { name: /Cotos/ });
    expect(cotosLinks.some((a) => (a as HTMLAnchorElement).href.includes("zona=cotos-puerto"))).toBe(true);
  });

  it("unknown zone value does not break and shows normal catalog", () => {
    render(
      <CamerasView
        {...baseProps}
        view="grid"
        zone="zona-inexistente"
        selectedId="dgtcam:999001"
        cameras={zoneCameras}
        total={zoneCameras.length}
      />,
    );

    expect(screen.getByDisplayValue("Todas las cámaras")).toBeInTheDocument();
    expect(screen.getAllByText("Fuera de zona").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Cotos").length).toBeGreaterThan(0);
  });

  it("combines zone with text and road/province filters (AND)", () => {
    render(
      <CamerasView
        {...baseProps}
        view="grid"
        zone="navacerrada-accesos"
        road="M-601"
        province="MADRID"
        query="12.7"
        selectedId="dgtcam:168411"
        cameras={zoneCameras}
        total={zoneCameras.length}
      />,
    );

    expect(screen.getByDisplayValue("Accesos vertiente madrileña (M-601/M-614)")).toBeInTheDocument();
    expect(screen.getAllByText("Acceso M-601 12.7").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Acceso M-601$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Fuera de zona/ })).not.toBeInTheDocument();
  });


  it("clear link removes zone and other filters", () => {
    render(
      <CamerasView
        {...baseProps}
        view="grid"
        zone="navacerrada-puerto"
        selectedId="dgtcam:161041"
        cameras={zoneCameras}
        total={zoneCameras.length}
      />,
    );
    const clear = screen.getByRole("link", { name: "Limpiar" });
    expect((clear as HTMLAnchorElement).getAttribute("href")).toBe("/camaras");
  });
});

describe("CamerasView image freshness UX", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setupIO();
    setVisibility("visible");
    localStorage.clear();
  });
  afterEach(() => { vi.useRealTimers(); });

  it("shows catalog observation and unknown capture time (never as image capture)", async () => {
    const camera = { ...cam(1), updatedAt: "2026-12-21T10:00:00Z", observedAt: "2026-12-21T10:00:00Z" };
    render(<CamerasView {...baseProps} view="grid" cameras={[camera]} selectedId="dgtcam:1" total={1} />);

    expect(screen.getByText("Catálogo de cámara")).toBeInTheDocument();
    expect(screen.getByText(/Información de catálogo observada:/)).toHaveTextContent("21/12/26, 11:00 (Madrid)");
    expect(screen.getByText(/La actualización del catálogo no indica la hora de captura de la imagen/)).toBeInTheDocument();
    expect(screen.getAllByText(/Hora de captura no confirmada por DGT/).length).toBeGreaterThan(0);
    // Must not claim live/real-time capture. (A negation like "No es vídeo en directo" is allowed.)
    expect(screen.queryByText(/^En directo$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Actualizada ahora/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Tiempo real/i)).not.toBeInTheDocument();
    expect(screen.getByText(/No es vídeo en directo/)).toBeInTheDocument();
  });

  it("shows image load state separately (loaded) and does not label as recent/live", async () => {
    const camera = { ...cam(1), imageUrl: "https://etraffic.dgt.es/camarasEtraffic/1.jpg" };
    render(<CamerasView {...baseProps} view="grid" cameras={[camera]} selectedId="dgtcam:1" total={1} />);
    const img = screen.getByRole("img", { name: "Vista de la cámara Camara 1" });
    await act(async () => { fireEvent.load(img); });
    expect(screen.getAllByText("Cargada").length).toBeGreaterThan(0);
    expect(screen.getByText("La imagen se ha podido cargar en el navegador.")).toBeInTheDocument();
    expect(screen.queryByText(/Actualizada ahora/i)).not.toBeInTheDocument();
  });

  it("shows error state when image fails without claiming availability", async () => {
    const camera = { ...cam(1), imageUrl: "https://etraffic.dgt.es/camarasEtraffic/1.jpg" };
    render(<CamerasView {...baseProps} view="grid" cameras={[camera]} selectedId="dgtcam:1" total={1} />);
    const img = screen.getByRole("img", { name: "Vista de la cámara Camara 1" });
    await act(async () => { fireEvent.error(img); });
    expect(screen.getAllByText("Error de carga").length).toBeGreaterThan(0);
    expect(screen.getByText("La imagen no se ha podido cargar ahora mismo.")).toBeInTheDocument();
  });

  it("handles missing catalog date without inventing capture time", async () => {
    const camera = { ...cam(1), updatedAt: "" as unknown as string };
    render(<CamerasView {...baseProps} view="grid" cameras={[camera]} selectedId="dgtcam:1" total={1} />);
    expect(screen.getByText("Información de catálogo observada: sin fecha disponible")).toBeInTheDocument();
    expect(screen.getAllByText(/Hora de captura no confirmada por DGT/).length).toBeGreaterThan(0);
  });
});

describe("CamerasView favorites", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setupIO();
    setVisibility("visible");
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function favCam(sourceId: string, name: string, road = "M-601", province = "MADRID"): Camera {
    return {
      ...cam(Number(sourceId.slice(-3)) || 1),
      id: `dgtcam:${sourceId}`,
      sourceId,
      name,
      road,
      province,
      roadDestination: "MADRID",
    } as unknown as Camera;
  }

  const cams = [
    favCam("161041", "Puerto Navacerrada"),
    favCam("161042", "Puerto Cotos", "SG-615", "SEGOVIA"),
    favCam("999001", "Fuera de zona", "A-6", "MADRID"),
  ];

  it("marks and unmarks a favorite and shows visual state", async () => {
    render(<CamerasView {...baseProps} view="grid" cameras={cams} total={cams.length} selectedId="dgtcam:161041" />);
    const saveBtns = screen.getAllByRole("button", { name: "Guardar Puerto Navacerrada en favoritas" });
    expect(saveBtns.length).toBeGreaterThan(0);
    expect(saveBtns[0]).toHaveAttribute("aria-pressed", "false");
    await act(async () => { fireEvent.click(saveBtns[0]); });
    const removeBtns = screen.getAllByRole("button", { name: "Quitar Puerto Navacerrada de favoritas" });
    expect(removeBtns.length).toBeGreaterThan(0);
    expect(removeBtns[0]).toHaveAttribute("aria-pressed", "true");
    // persisted
    expect(localStorage.getItem("nomecontroles:favorites:cameras:v1")).toContain("161041");
    await act(async () => { fireEvent.click(removeBtns[0]); });
    expect(screen.getAllByRole("button", { name: "Guardar Puerto Navacerrada en favoritas" }).length).toBeGreaterThan(0);
  });

  it("restores a saved camera after remount and removes it from Solo favoritas when unfavorited", async () => {
    localStorage.clear();
    const cameras = [cam(1), cam(2)];
    const firstRender = render(<CamerasView {...baseProps} view="grid" cameras={cameras} total={2} selectedId="dgtcam:1" />);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Guardar Camara 1 en favoritas" })[0]);
    });
    expect(localStorage.getItem("nomecontroles:favorites:cameras:v1")).toContain('"1"');
    firstRender.unmount();

    render(<CamerasView {...baseProps} view="grid" favoritesOnly cameras={cameras} total={2} selectedId="dgtcam:1" />);
    await act(async () => {});
    expect(screen.getByRole("link", { name: /Camara 1/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Camara 2/ })).not.toBeInTheDocument();
    expect(screen.getByText("Con imagen").nextElementSibling).toHaveTextContent("1");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Quitar Camara 1 de favoritas" })[0]);
    });
    expect(localStorage.getItem("nomecontroles:favorites:cameras:v1")).toContain('"ids":[]');
    expect(screen.queryByRole("link", { name: /Camara 1/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Ficha de cámara")).not.toBeInTheDocument();
    expect(screen.getByText("No hay cámaras con esos filtros")).toBeInTheDocument();
    expect(screen.getByText("Con imagen").nextElementSibling).toHaveTextContent("0");
  });

  it("filters only favorites and combines with search/zone filters", async () => {
    localStorage.setItem("nomecontroles:favorites:cameras:v1", JSON.stringify({ v: 1, ids: ["161041", "161042"] }));
    render(
      <CamerasView
        {...baseProps}
        view="grid"
        favoritesOnly
        zone="navacerrada-cotos"
        query="Puerto"
        cameras={cams}
        total={cams.length}
        selectedId="dgtcam:161041"
      />,
    );
    // hook loads from localStorage on mount
    await act(async () => {});
    expect(screen.getAllByText("Puerto Navacerrada").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Puerto Cotos").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Fuera de zona/ })).not.toBeInTheDocument();
  });

  it("resolves a direct favorites URL by fetching favorite details missing from the light SSR payload", async () => {
    vi.useRealTimers();
    localStorage.setItem("nomecontroles:favorites:cameras:v1", JSON.stringify({ v: 1, ids: ["161041"] }));
    const originalFetch = global.fetch;
    global.fetch = vi.fn(async (input) => {
      expect(String(input)).toContain("/api/backend/api/v1/cameras/dgtcam%3A161041");
      return new Response(JSON.stringify({ data: cams[0] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;
    try {
      render(<CamerasView {...baseProps} view="grid" favoritesOnly cameras={[]} total={0} selectedId="" />);
      expect(screen.getByText("Cargando favoritas guardadas en este navegador…")).toBeInTheDocument();
      expect(await screen.findByRole("link", { name: /Puerto Navacerrada/ }, { timeout: 3000 })).toBeInTheDocument();
      expect(screen.queryByText("Cargando favoritas guardadas en este navegador…")).not.toBeInTheDocument();
    } finally {
      global.fetch = originalFetch;
      vi.useFakeTimers();
    }
  });

  it("handles corrupt localStorage without breaking", async () => {
    localStorage.setItem("nomecontroles:favorites:cameras:v1", "{not-json");
    render(<CamerasView {...baseProps} view="grid" cameras={cams} total={cams.length} selectedId="dgtcam:161041" />);
    await act(async () => {});
    expect(screen.getAllByText("Puerto Navacerrada").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Guardar Puerto Navacerrada en favoritas" }).length).toBeGreaterThan(0);
  });

  it("keeps favorites filter working when a favorited camera no longer exists upstream", async () => {
    localStorage.setItem("nomecontroles:favorites:cameras:v1", JSON.stringify({ v: 1, ids: ["161041", "999999"] }));
    const originalFetch = global.fetch;
    global.fetch = vi.fn(async () => new Response(JSON.stringify({ error: "not found" }), { status: 404 })) as unknown as typeof fetch;
    try {
      render(<CamerasView {...baseProps} view="grid" favoritesOnly cameras={[cams[2]]} total={1} selectedId="dgtcam:999001" />);
      await act(async () => {});
      await act(async () => {});
      expect(screen.queryByRole("link", { name: /Puerto Navacerrada/ })).not.toBeInTheDocument();
      expect(screen.getByText("No hay cámaras con esos filtros")).toBeInTheDocument();
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe("CamerasView mountain zones (PR B semantics)", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    setupIO();
    setVisibility("visible");
  });
  afterEach(() => { vi.useRealTimers(); });

  function zcam(sourceId: string, name: string, road = "M-601", province = "MADRID"): Camera {
    return {
      ...cam(Number(sourceId.replace(/\D/g, "").slice(-3)) || 1),
      id: `dgtcam:${sourceId}`,
      sourceId,
      name,
      road,
      province,
      roadDestination: "MADRID",
    } as unknown as Camera;
  }

  const cams = [
    zcam("163996", "Puerto Navacerrada CL-601", "CL-601", "SEGOVIA"),
    zcam("161041", "Puerto Navacerrada M-601"),
    zcam("161042", "Cotos SG-615", "SG-615", "SEGOVIA"),
    zcam("163994", "Acceso Madrid M-601"),
    zcam("163995", "Acceso Segovia CL-601", "CL-601", "SEGOVIA"),
    zcam("999001", "Fuera de zona", "A-6", "MADRID"),
  ];

  it("shows 163995 only in Segovia access zone (not puerto, not umbrella)", () => {
    const { rerender } = render(
      <CamerasView {...baseProps} view="grid" zone="accesos-segovia-cl601" cameras={cams} total={cams.length} selectedId="dgtcam:163995" />,
    );
    expect(screen.getByDisplayValue("Acceso vertiente segoviana (CL-601)")).toBeInTheDocument();
    expect(screen.getAllByText("Acceso Segovia CL-601").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Puerto Navacerrada/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Cotos SG-615/ })).not.toBeInTheDocument();

    rerender(<CamerasView {...baseProps} view="grid" zone="navacerrada-puerto" cameras={cams} total={cams.length} selectedId="dgtcam:163996" />);
    expect(screen.queryByRole("link", { name: /Acceso Segovia CL-601/ })).not.toBeInTheDocument();

    rerender(<CamerasView {...baseProps} view="grid" zone="navacerrada-cotos" cameras={cams} total={cams.length} selectedId="dgtcam:163996" />);
    expect(screen.getAllByText("Puerto Navacerrada CL-601").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Cotos SG-615").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Acceso Segovia CL-601/ })).not.toBeInTheDocument();
  });

  it("keeps unknown zone fallback (shows normal catalog)", () => {
    render(<CamerasView {...baseProps} view="grid" zone="valdesqui" cameras={cams} total={cams.length} selectedId="dgtcam:999001" />);
    expect(screen.getByDisplayValue("Todas las cámaras")).toBeInTheDocument();
    expect(screen.getAllByText("Fuera de zona").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Acceso Segovia CL-601").length).toBeGreaterThan(0);
  });

  it("preserves zone in generated links and favorites filter stays compatible", async () => {
    localStorage.setItem("nomecontroles:favorites:cameras:v1", JSON.stringify({ v: 1, ids: ["163995"] }));
    render(
      <CamerasView {...baseProps} view="grid" zone="accesos-segovia-cl601" favoritesOnly cameras={cams} total={cams.length} selectedId="dgtcam:163995" />,
    );
    await act(async () => {});
    expect(screen.getAllByText("Acceso Segovia CL-601").length).toBeGreaterThan(0);
    const links = screen.getAllByRole("link", { name: /Acceso Segovia CL-601/ }) as HTMLAnchorElement[];
    expect(links.some((a) => a.href.includes("zona=accesos-segovia-cl601"))).toBe(true);
    expect(links.some((a) => a.href.includes("favoritas=1"))).toBe(true);
  });
});

describe("CamerasView mountain coverage context (Fase C)", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    setupIO();
    setVisibility("visible");
  });
  afterEach(() => { vi.useRealTimers(); });

  function zcam(sourceId: string, name: string, road = "M-601", province = "MADRID"): Camera {
    return {
      ...cam(Number(sourceId.replace(/\D/g, "").slice(-3)) || 1),
      id: `dgtcam:${sourceId}`,
      sourceId,
      name,
      road,
      province,
      roadDestination: "MADRID",
    } as unknown as Camera;
  }

  const cams = [
    zcam("163996", "Puerto Navacerrada CL-601", "CL-601", "SEGOVIA"),
    zcam("161041", "Puerto Navacerrada M-601"),
    zcam("161042", "Cotos SG-615", "SG-615", "SEGOVIA"),
    zcam("163994", "Acceso Madrid M-601"),
    zcam("163995", "Acceso Segovia CL-601", "CL-601", "SEGOVIA"),
  ];

  it("shows context for selected zone with type and camera count", () => {
    render(<CamerasView {...baseProps} view="grid" zone="navacerrada-accesos" cameras={cams} total={cams.length} selectedId="dgtcam:163994" />);
    expect(screen.getByText("Contexto de zona")).toBeInTheDocument();
    expect(screen.getByText(/Acceso \/ vertiente/)).toBeInTheDocument();
    expect(screen.getByText(/Cámaras incluidas:/)).toBeInTheDocument();
    expect(screen.getByText((_, el) => el?.tagName.toLowerCase() === "p" && (el.textContent || "").includes("Cámaras incluidas:") && (el.textContent || "").includes("5"))).toBeInTheDocument();
    expect(screen.getByText(/POV\/orientación:/)).toBeInTheDocument();
    expect(screen.getByText(/no verificada/)).toBeInTheDocument();
    expect(screen.getByText(/Hora de captura DGT:/)).toBeInTheDocument();
    expect(screen.getAllByText(/no confirmada/).length).toBeGreaterThan(0);
    expect(screen.getByText(/sin comprobaciones activas/)).toBeInTheDocument();
  });

  it("shows Valdesqui informational note and does not offer Valdesqui as selectable zone", () => {
    render(<CamerasView {...baseProps} view="grid" zone="navacerrada-puerto" cameras={cams} total={cams.length} selectedId="dgtcam:163996" />);
    expect(screen.getByText(/Valdesquí: sin cámara dedicada confirmada en el catálogo DGT consultado/)).toBeInTheDocument();
    expect(screen.getByText(/No se asignan cámaras por proximidad/)).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Valdesquí/i })).not.toBeInTheDocument();
  });

  it("shows 163995 as Segovia access (not port) in detail and keeps URL/favorite compatibility", async () => {
    localStorage.setItem("nomecontroles:favorites:cameras:v1", JSON.stringify({ v: 1, ids: ["163995"] }));
    render(<CamerasView {...baseProps} view="grid" zone="accesos-segovia-cl601" favoritesOnly cameras={cams} total={cams.length} selectedId="dgtcam:163995" />);
    await act(async () => {});
    expect(screen.getAllByText("Acceso Segovia CL-601").length).toBeGreaterThan(0);
    expect(screen.getByText("Acceso segoviano (CL-601), no es una cámara del puerto de Navacerrada.")).toBeInTheDocument();
    expect(screen.queryByText(/cámara del puerto de Navacerrada\./i)).not.toBeNull();
    // no port claim
    expect(screen.queryByText(/Puerto de Navacerrada \(puerto\)/)).not.toBeInTheDocument();
    const links = screen.getAllByRole("link", { name: /Acceso Segovia CL-601/ }) as HTMLAnchorElement[];
    expect(links.some((a) => a.href.includes("zona=accesos-segovia-cl601"))).toBe(true);
    expect(links.some((a) => a.href.includes("favoritas=1"))).toBe(true);
  });

  it("does not claim recent capture or confirmed weather conditions", () => {
    render(<CamerasView {...baseProps} view="grid" zone="cotos-puerto" cameras={cams} total={cams.length} selectedId="dgtcam:161042" />);
    expect(screen.queryByText(/captura reciente confirmada/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/meteorología confirmada/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/condiciones confirmadas/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/nieve confirmada/i)).not.toBeInTheDocument();
  });
});

describe("CamerasView D2 availability semantics", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setupIO();
    setVisibility("visible");
    localStorage.clear();
  });
  afterEach(() => { vi.useRealTimers(); });

  function camWithAvail(id: number, sourceId: string, status: Camera["status"], imageAvailability: Camera["imageAvailability"]): Camera {
    return {
      ...cam(id),
      id: `dgtcam:${sourceId}`,
      sourceId,
      name: `Cam ${sourceId}`,
      status,
      imageAvailability,
    } as unknown as Camera;
  }

  it("counts only imageAvailability.status=available and never counts unknown/unavailable/stale_check/absent", () => {
    const cams: Camera[] = [
      camWithAvail(1, "1001", "available", { status: "available", checkedAt: "2026-06-10T10:00:00Z" }),
      camWithAvail(2, "1002", "available", { status: "unavailable", checkedAt: "2026-06-10T10:00:00Z" }),
      camWithAvail(3, "1003", "available", { status: "unknown", checkedAt: "2026-06-10T10:00:00Z" }),
      camWithAvail(4, "1004", "available", { status: "stale_check", checkedAt: "2026-06-10T10:00:00Z" }),
      camWithAvail(5, "1005", "available", null),
    ];
    render(<CamerasView {...baseProps} cameras={cams} total={cams.length} selectedId="dgtcam:1001" />);
    expect(screen.getByText("Imágenes disponibles")).toBeInTheDocument();
    expect(screen.getByText(/Comprobaciones de imagen \(4 con resultado\)/)).toBeInTheDocument();
    // only 1 is available by D2; the 5 catalog-available must NOT be used as D2 available count
    const card = screen.getByText("Imágenes disponibles").closest("div");
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("1");
    expect(card?.textContent).not.toContain("5");
  });

  it("shows explicit no-D2-data state when there are no checks", () => {
    const cams: Camera[] = [
      camWithAvail(1, "2001", "available", null),
      camWithAvail(2, "2002", "unknown", undefined),
    ];
    render(<CamerasView {...baseProps} cameras={cams} total={cams.length} selectedId="dgtcam:2001" />);
    expect(screen.getAllByText("Sin comprobación reciente").length).toBeGreaterThan(0);
    expect(screen.getByText("Sin comprobaciones recientes")).toBeInTheDocument();
    expect(screen.queryByText(/Comprobaciones de imagen \(/)).not.toBeInTheDocument();
  });

  it("catalog filter label is explicit and URL/status filter keeps using camera.status", () => {
    const cams: Camera[] = [
      camWithAvail(1, "3001", "available", { status: "unavailable", checkedAt: "2026-06-10T10:00:00Z" }),
      camWithAvail(2, "3002", "unavailable", { status: "available", checkedAt: "2026-06-10T10:00:00Z" }),
    ];
    render(<CamerasView {...baseProps} cameras={cams} total={cams.length} selectedId="dgtcam:3001" status="available" />);
    expect(screen.getByLabelText("Estado del catálogo (DGT)")).toBeInTheDocument();
    // filtered by camera.status=available (cam 3001 only), not by D2
    expect(screen.getAllByText("Cam 3001").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Cam 3002/ })).not.toBeInTheDocument();
  });

  it("detail distinguishes catalog state, browser load and D2; shows no-D2 message when absent", () => {
    const cams: Camera[] = [camWithAvail(1, "4001", "unknown", null)];
    render(<CamerasView {...baseProps} view="grid" cameras={cams} total={cams.length} selectedId="dgtcam:4001" />);
    expect(screen.getByText("Estado (catálogo)")).toBeInTheDocument();
    expect(screen.getByText("Carga de imagen")).toBeInTheDocument();
    expect(screen.getByText("No hay una comprobación reciente de la imagen.")).toBeInTheDocument();
  });

  it("detail shows D2 availability when check exists without claiming capture freshness", () => {
    const cams: Camera[] = [camWithAvail(1, "5001", "unknown", { status: "available", checkedAt: "2026-06-10T10:00:00Z" })];
    render(<CamerasView {...baseProps} view="grid" cameras={cams} total={cams.length} selectedId="dgtcam:5001" />);
    expect(screen.getByText(/Comprobación de imagen: disponible/)).toBeInTheDocument();
    expect(screen.getByText(/No confirma captura reciente/)).toBeInTheDocument();
  });

  it("treats imageAvailability object as D2 data even without checkedAt (edge case)", () => {
    const cams: Camera[] = [
      camWithAvail(1, "6001", "unknown", { status: "available", checkedAt: null }),
      camWithAvail(2, "6002", "unknown", { status: "unknown" }),
      camWithAvail(3, "6003", "available", null),
      camWithAvail(4, "6004", "available", undefined),
    ];
    render(<CamerasView {...baseProps} view="grid" cameras={cams} total={cams.length} selectedId="dgtcam:6001" />);
    // Counter: 2 D2 results exist (6001,6002), only 6001 is available; null/undefined do not count as data or available.
    expect(screen.getByText("Imágenes disponibles")).toBeInTheDocument();
    expect(screen.getByText(/Comprobaciones de imagen \(2 con resultado\)/)).toBeInTheDocument();
    const card = screen.getByText("Imágenes disponibles").closest("div");
    expect(card?.textContent).toContain("1");
    expect(card?.textContent).not.toContain("4");
    // Detail for selected 6001 (available, no checkedAt): shows D2 status, no fake date, no "sin datos".
    expect(screen.getByText(/Comprobación de imagen: disponible/)).toBeInTheDocument();
    expect(screen.queryByText(/No hay una comprobación reciente de la imagen/)).not.toBeInTheDocument();
    expect(screen.getByText(/No confirma captura reciente/)).toBeInTheDocument();
  });

  it("shows D2 unknown status in detail when result exists without checkedAt", () => {
    const cams: Camera[] = [camWithAvail(1, "7001", "available", { status: "unknown" })];
    render(<CamerasView {...baseProps} view="grid" cameras={cams} total={cams.length} selectedId="dgtcam:7001" />);
    expect(screen.getByText(/Comprobaciones de imagen \(1 con resultado\)/)).toBeInTheDocument();
    const card = screen.getByText("Imágenes disponibles").closest("div");
    expect(card?.textContent).toContain("0");
    expect(screen.getByText(/Comprobación de imagen: desconocida/)).toBeInTheDocument();
    expect(screen.queryByText(/No hay una comprobación reciente de la imagen/)).not.toBeInTheDocument();
  });
});
