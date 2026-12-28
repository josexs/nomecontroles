/** @vitest-environment jsdom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Camera, Incident, SpeedControl } from "@/types/traffic";
import type { GlobalSearchResults } from "@/lib/global-search";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={typeof href === "string" ? href : "#"} {...rest}>{children}</a>
  ),
}));

vi.mock("@/lib/global-search", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/global-search")>();
  return { ...actual, searchAll: vi.fn(), useDebouncedValue: (value: string) => value };
});

import { searchAll } from "@/lib/global-search";
import { BuscarView } from "@/features/search/buscar-view";

const mockSearchAll = vi.mocked(searchAll);

afterEach(() => vi.clearAllMocks());

function incident(id: string): Incident {
  return {
    id, road: "A-6", title: `Incidencia ${id}`, description: "", location: "km 5", province: "Madrid",
    severity: "minor", status: "active", category: "works", reportedAt: null, updatedAt: null,
    observedAt: "2026-12-28T00:00:00Z", source: { name: "DGT", kind: "official" }, freshness: "live",
    geometry: { type: "Point", coordinates: [-3.7, 40.4] },
  } as Incident;
}

function camera(id: string): Camera {
  return {
    id, name: `Cámara ${id}`, road: "A-6", province: "Madrid", direction: "positive", status: "available",
    observedAt: "2026-12-28T00:00:00Z", source: { name: "DGT", kind: "official" }, freshness: "live",
    geometry: { type: "Point", coordinates: [-3.7, 40.4] },
  } as Camera;
}

function control(id: string): SpeedControl {
  return {
    id, kind: "fixed", name: `Radar A-6 ${id}`, road: "A-6", province: "Madrid", direction: "positive",
    observedAt: "2026-12-28T00:00:00Z", source: { name: "DGT", kind: "official" }, freshness: "live",
    geometry: { type: "Point", coordinates: [-3.7, 40.4] },
  } as SpeedControl;
}

function results(page: number, hasMore: boolean): GlobalSearchResults {
  const radar = control(`r${page}`);
  radar.geometry = { type: "Point", coordinates: [-3.7 - page / 10, 40.4] };
  return {
    incidents: { items: [incident(`i${page}`)], total: 2, mode: "live", hasMore },
    cameras: { items: [camera(`c${page}`)], total: 2, mode: "live", hasMore },
    speedControls: { items: [radar], total: 2, mode: "live", hasMore },
  };
}

describe("BuscarView pagination", () => {
  it("loads the next block and keeps per-category shown/total counts", async () => {
    mockSearchAll.mockResolvedValueOnce(results(1, true)).mockResolvedValueOnce(results(2, false));
    render(<BuscarView initialQuery="A-6" />);

    expect(await screen.findByText("Incidencias (1 de 2)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cargar 10 resultados más por categoría" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cargar 10 resultados más por categoría" }));

    await waitFor(() => expect(screen.getByText("Incidencias (2)")).toBeInTheDocument());
    expect(screen.getByText("Cámaras (2)")).toBeInTheDocument();
    expect(screen.getByText("Radares y tramos de velocidad (2)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cargar 10 resultados más por categoría" })).not.toBeInTheDocument();
    expect(mockSearchAll).toHaveBeenNthCalledWith(1, "A-6", expect.any(AbortSignal), 10, 0);
    expect(mockSearchAll).toHaveBeenNthCalledWith(2, "A-6", expect.any(AbortSignal), 10, 10);
  });
});
