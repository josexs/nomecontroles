import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./api", () => ({
  getCameras: vi.fn(),
  getSourceStatus: vi.fn(),
}));

vi.mock("@/data/demo", () => ({
  cameras: [
    {
      id: "cam-demo-1",
      name: "A-6 · Demo",
      road: "A-6",
      province: "Madrid",
      direction: "Entrada",
      status: "available",
      updatedAt: "2026-05-15 09:25",
      source: { name: "Demo", kind: "demo" },
      freshness: "demo",
      demoVariant: "highway",
    },
  ],
}));

import { getCameras } from "./api";
import { loadCameras } from "./cameras";

const mockedGetCameras = vi.mocked(getCameras);

function liveCamera(id: string) {
  return {
    id,
    sourceId: id,
    name: "A-62 · BURGOS",
    road: "A-62",
    province: "BURGOS",
    region: "",
    direction: "negative",
    status: "unknown" as const,
    geometry: { type: "Point" as const, coordinates: [-3.94, 42.26] },
    source: { name: "DGT (NAP DATEX2 v3.7 cameras)", kind: "official" as const },
    observedAt: "2026-12-12T10:00:00Z",
    updatedAt: "2026-12-12T10:00:00Z",
    freshness: "live" as const,
  };
}

afterEach(() => vi.clearAllMocks());

describe("loadCameras", () => {
  it("returns live cameras on success", async () => {
    mockedGetCameras.mockResolvedValue({
      items: [liveCamera("dgtcam:1")],
      total: 1,
      limit: 50,
      offset: 0,
      mode: "live",
    });
    const res = await loadCameras({ road: "A-62" });
    expect(res.mode).toBe("live");
    expect(res.isDemoFallback).toBe(false);
    expect(res.cameras).toHaveLength(1);
    expect(res.cameras[0].road).toBe("A-62");
    expect(mockedGetCameras).toHaveBeenCalledWith({ road: "A-62" });
  });

  it("returns empty live state when the API has no cameras", async () => {
    mockedGetCameras.mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0, mode: "live" });
    const res = await loadCameras({});
    expect(res.mode).toBe("live");
    expect(res.isEmpty).toBe(true);
  });

  it("falls back to demo fixtures when the API fails", async () => {
    mockedGetCameras.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      mode: "demo-fallback",
      error: "connect ECONNREFUSED",
    });
    const res = await loadCameras({});
    expect(res.mode).toBe("demo-fallback");
    expect(res.isDemoFallback).toBe(true);
    expect(res.cameras).toHaveLength(1);
    expect(res.apiError).toContain("ECONNREFUSED");
  });

  it("filters demo fixtures by road", async () => {
    mockedGetCameras.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      mode: "demo-fallback",
    });
    const res = await loadCameras({ road: "M-30" });
    expect(res.cameras).toHaveLength(0);
    expect(res.isEmpty).toBe(true);
  });
});
