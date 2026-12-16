import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "@/app/page";
import { AdminApiError } from "@/lib/api";

const { mockMe, mockOverview } = vi.hoisted(() => ({
  mockMe: vi.fn(),
  mockOverview: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...((await importOriginal()) as object),
  adminMe: mockMe,
  adminOverview: mockOverview,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => "nome_admin_session=abc" }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  redirect: (url: string) => {
    const err = new Error(`NEXT_REDIRECT ${url}`);
    (err as Error & { digest?: string }).digest = "NEXT_REDIRECT";
    throw err;
  },
}));

const OVERVIEW = {
  api: { status: "ok", service: "nomecontroles-api", time: "2026-12-13T12:00:00.000Z" },
  mongo: { backend: "memory", connected: false, latencyMs: null },
  sources: [
    {
      sourceKey: "dgt_incidents_v37",
      name: "DGT (NAP DATEX2 v3.7 incidents)",
      enabled: true,
      lastAttemptAt: "2026-12-13T12:00:00.000Z",
      lastSuccessAt: "2026-12-13T12:00:00.000Z",
      lastErrorAt: null,
      lastError: null,
      lastRecordCount: 741,
      lastDurationMs: 198,
      lastRunStatus: "ok",
      freshness: "live",
    },
    {
      sourceKey: "dgt_radars_v1",
      name: "DGT radares",
      enabled: true,
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastErrorAt: null,
      lastError: null,
      lastRecordCount: null,
      lastDurationMs: null,
      lastRunStatus: null,
      freshness: "unavailable",
    },
  ],
  counts: { incidents: 741, cameras: 1983, speedControls: 737 },
};

beforeEach(() => {
  mockMe.mockReset();
  mockOverview.mockReset();
});

describe("DashboardPage", () => {
  it("renders real counts and source states", async () => {
    mockMe.mockResolvedValue({ username: "admin" });
    mockOverview.mockResolvedValue(OVERVIEW);
    render(await DashboardPage());
    expect(await screen.findByText("Incidencias")).toBeInTheDocument();
    expect(screen.getByText("Cámaras")).toBeInTheDocument();
    expect(screen.getByText("Controles")).toBeInTheDocument();
    const values = screen.getAllByText((_, el) => el?.tagName === "P" && /\d/.test(el?.textContent ?? ""), {
      selector: "p",
    });
    const digits = values.map((el) => (el.textContent ?? "").replace(/\D/g, ""));
    expect(digits).toEqual(expect.arrayContaining(["741", "1983", "737"]));
    expect(screen.getByText("DGT (NAP DATEX2 v3.7 incidents)")).toBeInTheDocument();
    // Live source vs never-ingested source are visually distinct.
    expect(screen.getAllByText("Correcto")).toHaveLength(2); // API + incidents source
    expect(screen.getAllByText("Desconocido")).toHaveLength(2); // memory MongoDB + radars source
    expect(screen.getByText("Cerrar sesión")).toBeInTheDocument();
  });

  it("shows an error panel with retry when the overview fails", async () => {
    mockMe.mockResolvedValue({ username: "admin" });
    mockOverview.mockRejectedValue(new AdminApiError(0, "unavailable", "No se pudo contactar con la API"));
    render(await DashboardPage());
    expect(await screen.findByText("No se pudo cargar el estado")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reintentar" })).toHaveAttribute("href", "/");
  });

  it("redirects to login when the session is invalid", async () => {
    mockMe.mockRejectedValue(new AdminApiError(401, "unauthorized", "Sesión no válida"));
    await expect(DashboardPage()).rejects.toThrow();
    expect(mockOverview).not.toHaveBeenCalled();
  });

  it("shows an error panel (no redirect) when SSR config is missing", async () => {
    mockMe.mockRejectedValue(
      new AdminApiError(0, "unavailable", "Falta API_INTERNAL_URL en el servidor"),
    );
    render(await DashboardPage());
    expect(await screen.findByText("No se pudo cargar el estado")).toBeInTheDocument();
    expect(screen.getByText(/Falta API_INTERNAL_URL en el servidor/)).toBeInTheDocument();
    expect(mockOverview).not.toHaveBeenCalled();
  });

  it("shows an error panel (no redirect) when the API is unreachable during session check", async () => {
    mockMe.mockRejectedValue(new AdminApiError(0, "unavailable", "No se pudo contactar con la API"));
    render(await DashboardPage());
    expect(await screen.findByText("No se pudo cargar el estado")).toBeInTheDocument();
    expect(screen.getByText(/No se pudo contactar con la API/)).toBeInTheDocument();
    expect(mockOverview).not.toHaveBeenCalled();
  });
});
