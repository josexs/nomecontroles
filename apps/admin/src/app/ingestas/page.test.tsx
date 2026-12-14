import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IngestasPage from "@/app/ingestas/page";
import { AdminApiError } from "@/lib/api";

const { mockMe, mockOverview, mockRuns, mockTrigger, mockPush } = vi.hoisted(() => ({
  mockMe: vi.fn(),
  mockOverview: vi.fn(),
  mockRuns: vi.fn(),
  mockTrigger: vi.fn(),
  mockPush: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...((await importOriginal()) as object),
  adminMe: mockMe,
  adminOverview: mockOverview,
  adminRuns: mockRuns,
  adminTriggerIngest: mockTrigger,
}));

vi.mock("next/navigation", () => {
  // Stable object across renders, like the real Next.js router.
  const stableRouter = { push: mockPush, refresh: vi.fn() };
  return {
    useRouter: () => stableRouter,
    usePathname: () => "/ingestas",
  };
});

function source(key: string, overrides = {}) {
  return {
    sourceKey: key,
    name: `Name ${key}`,
    enabled: true,
    lastAttemptAt: "2026-12-14T12:00:00.000Z",
    lastSuccessAt: "2026-12-14T12:00:00.000Z",
    lastErrorAt: null,
    lastError: null,
    lastRecordCount: 5,
    lastDurationMs: 100,
    lastRunStatus: "ok",
    freshness: "live",
    ...overrides,
  };
}

function run(id: string, overrides = {}) {
  return {
    id,
    sourceKey: "dgt_incidents_v37",
    sourceName: "Name dgt_incidents_v37",
    trigger: "scheduled",
    startedAt: "2026-12-14T12:00:00.000Z",
    finishedAt: "2026-12-14T12:00:05.000Z",
    durationMs: 5000,
    status: "ok",
    recordsProcessed: 10,
    recordsInserted: 2,
    recordsUpdated: 8,
    error: null,
    ...overrides,
  };
}

const OVERVIEW = {
  api: { status: "ok", service: "nomecontroles-api", time: "2026-12-14T12:00:00.000Z" },
  mongo: { backend: "memory", connected: false, latencyMs: null },
  sources: [source("dgt_incidents_v37"), source("dgt_cameras_v37"), source("dgt_radars_v1")],
  counts: { incidents: 1, cameras: 2, speedControls: 3 },
};

beforeEach(() => {
  mockPush.mockClear();
  mockMe.mockReset().mockResolvedValue({ username: "admin" });
  mockOverview.mockReset().mockResolvedValue(OVERVIEW);
  mockRuns.mockReset().mockResolvedValue({ runs: [run("r1"), run("r2")], total: 2, limit: 10, offset: 0 });
  mockTrigger.mockReset();
});

describe("IngestasPage", () => {
  it("renders sources with manual buttons and the run history", async () => {
    render(<IngestasPage />);
    expect(await screen.findByText("Fuentes y ejecución manual")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Ejecutar ingesta" })).toHaveLength(3);
    expect(await screen.findByText("#r1")).toBeInTheDocument();
    expect(screen.getByText("1–2 de 2")).toBeInTheDocument();
  });

  it("marks sources without manual support as unavailable", async () => {
    mockOverview.mockResolvedValue({ ...OVERVIEW, sources: [...OVERVIEW.sources, source("dgt_future")] });
    render(<IngestasPage />);
    await screen.findByText("dgt_future", { selector: "p" });
    expect(screen.getByText("Ejecución manual no disponible.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Ejecutar ingesta" })).toHaveLength(3);
  });

  it("refetches when filters change and paginates forward and back", async () => {
    mockRuns.mockResolvedValue({ runs: [run("r1")], total: 25, limit: 10, offset: 0 });
    render(<IngestasPage />);
    await screen.findByText("#r1");

    fireEvent.change(screen.getByLabelText("Fuente"), { target: { value: "dgt_cameras_v37" } });
    await waitFor(() =>
      expect(mockRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ source: "dgt_cameras_v37", limit: 10, offset: 0 }),
      ),
    );

    fireEvent.change(screen.getByLabelText("Resultado"), { target: { value: "error" } });
    await waitFor(() =>
      expect(mockRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ source: "dgt_cameras_v37", status: "error", limit: 10, offset: 0 }),
      ),
    );

    mockRuns.mockResolvedValue({ runs: [run("r11")], total: 25, limit: 10, offset: 10 });
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    await waitFor(() => expect(mockRuns).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 10 })));
    expect(await screen.findByText("#r11")).toBeInTheDocument();

    mockRuns.mockResolvedValue({ runs: [run("r1")], total: 25, limit: 10, offset: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Anterior" }));
    await waitFor(() => expect(mockRuns).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0 })));
  });

  it("asks for confirmation, prevents double submit and refreshes history", async () => {
    let resolveTrigger!: (run: unknown) => void;
    mockTrigger.mockReturnValue(new Promise((resolve) => (resolveTrigger = resolve as (run: unknown) => void)));
    render(<IngestasPage />);
    await screen.findByText("#r1");

    fireEvent.click(screen.getAllByRole("button", { name: "Ejecutar ingesta" })[0]);
    expect(await screen.findByText(/¿Ejecutar la ingesta de dgt_incidents_v37 ahora\?/)).toBeInTheDocument();

    // The confirm step unmounts on submit and the trigger button goes
    // disabled while the run is in flight: a second submit is impossible.
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByRole("button", { name: "Ejecutando…" })).toBeDisabled();
    expect(mockTrigger).toHaveBeenCalledTimes(1);

    resolveTrigger(run("r-new", { trigger: "manual" }));
    expect(await screen.findByText(/completada/)).toBeInTheDocument();
    await waitFor(() => expect(mockRuns.mock.calls.length).toBeGreaterThan(1));
    expect(mockOverview.mock.calls.length).toBeGreaterThan(1);
  });

  it("shows the conflict message when a run is already in progress", async () => {
    mockTrigger.mockRejectedValue(new AdminApiError(409, "conflict", "Ya hay una ingesta en curso para esta fuente"));
    render(<IngestasPage />);
    await screen.findByText("#r1");
    fireEvent.click(screen.getAllByRole("button", { name: "Ejecutar ingesta" })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("en curso");
  });

  it("shows empty, loading and error states", async () => {
    mockRuns.mockImplementation(() => new Promise(() => {}));
    const { unmount } = render(<IngestasPage />);
    expect(await screen.findByText("Cargando historial…")).toBeInTheDocument();
    unmount();

    mockRuns.mockResolvedValue({ runs: [], total: 0, limit: 10, offset: 0 });
    render(<IngestasPage />);
    expect(await screen.findByText("Sin ejecuciones registradas para estos filtros.")).toBeInTheDocument();
  });

  it("shows the error panel with retry", async () => {
    mockRuns.mockRejectedValue(new AdminApiError(0, "unavailable", "No se pudo contactar con la API"));
    render(<IngestasPage />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No se pudo contactar");
    mockRuns.mockResolvedValue({ runs: [run("r1")], total: 1, limit: 10, offset: 0 });
    fireEvent.click(within(alert).getByText("Reintentar"));
    expect(await screen.findByText("#r1")).toBeInTheDocument();
  });

  it("redirects to login when the session is invalid", async () => {
    mockMe.mockRejectedValue(new AdminApiError(401, "unauthorized", "Sesión no válida"));
    render(<IngestasPage />);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/login"));
  });
});
