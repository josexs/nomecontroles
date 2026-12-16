import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IngestaDetailPage from "@/app/ingestas/[id]/page";
import { AdminApiError } from "@/lib/api";

const { mockMe, mockRun, mockPush } = vi.hoisted(() => ({
  mockMe: vi.fn(),
  mockRun: vi.fn(),
  mockPush: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...((await importOriginal()) as object),
  adminMe: mockMe,
  adminRun: mockRun,
}));

vi.mock("next/navigation", () => {
  // Stable object across renders, like the real Next.js router.
  const stableRouter = { push: mockPush, refresh: vi.fn() };
  return {
    useRouter: () => stableRouter,
    useParams: () => ({ id: "run-1" }),
    usePathname: () => "/ingestas/run-1",
  };
});

const RUN = {
  id: "run-1",
  sourceKey: "dgt_incidents_v37",
  sourceName: "DGT incidents",
  trigger: "manual",
  startedAt: "2026-12-14T12:00:00.000Z",
  finishedAt: "2026-12-14T12:00:05.000Z",
  durationMs: 5000,
  status: "ok",
  recordsProcessed: 743,
  recordsInserted: 12,
  recordsUpdated: 731,
  error: null,
};

beforeEach(() => {
  mockPush.mockClear();
  mockMe.mockReset().mockResolvedValue({ username: "admin" });
  mockRun.mockReset().mockResolvedValue(RUN);
});

describe("IngestaDetailPage", () => {
  it("renders the persisted run detail", async () => {
    render(<IngestaDetailPage />);
    expect(await screen.findByText("DGT incidents")).toBeInTheDocument();
    expect(screen.getByText("Correcta")).toBeInTheDocument();
    expect(screen.getByText("Manual")).toBeInTheDocument();
    expect(screen.getByText("743 proc. · 12 ins. · 731 act.")).toBeInTheDocument();
    expect(screen.getByText("5.0 s")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver al historial" })).toHaveAttribute("href", "/ingestas");
  });

  it("shows a clear not-found panel for unknown ids", async () => {
    mockRun.mockRejectedValue(new AdminApiError(404, "not_found", "Registro no encontrado"));
    render(<IngestaDetailPage />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Registro no encontrado");
  });

  it("shows the error panel when the API fails", async () => {
    mockRun.mockRejectedValue(new AdminApiError(0, "unavailable", "No se pudo contactar con la API"));
    render(<IngestaDetailPage />);
    expect(await screen.findByText("No se pudo cargar la ejecución")).toBeInTheDocument();
  });

  it("redirects to login when the session is invalid", async () => {
    mockMe.mockRejectedValue(new AdminApiError(401, "unauthorized", "Sesión no válida"));
    render(<IngestaDetailPage />);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/login"));
  });
});
