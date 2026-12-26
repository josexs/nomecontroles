import { afterEach, describe, expect, it, vi } from "vitest";
import type { Camera } from "@/types/traffic";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    getCameras: vi.fn(),
    getSourceStatus: vi.fn(),
  };
});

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
import { loadAllCameras, loadCameras, matchesCameraQuery } from "./cameras";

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
    expect(mockedGetCameras).toHaveBeenCalledWith({ road: "A-62", timeoutMs: 12000 });
  });

  it("returns empty live state when the API has no cameras", async () => {
    mockedGetCameras.mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0, mode: "live" });
    const res = await loadCameras({});
    expect(res.mode).toBe("live");
    expect(res.isEmpty).toBe(true);
  });

  it("returns empty result when the API fails (no demo fixtures)", async () => {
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
    expect(res.cameras).toEqual([]);
    expect(res.total).toBe(0);
    expect(res.isEmpty).toBe(true);
    expect(res.apiError).toContain("ECONNREFUSED");
  });

  it("preserves the feed imageUrl for hotlink display", async () => {
    mockedGetCameras.mockResolvedValue({
      items: [
        {
          ...liveCamera("dgtcam:1"),
          imageUrl: "https://etraffic.dgt.es/camarasEtraffic/176130.jpg",
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
      mode: "live",
    });
    const res = await loadCameras({});
    expect(res.cameras[0].imageUrl).toBe("https://etraffic.dgt.es/camarasEtraffic/176130.jpg");
  });
});

describe("loadAllCameras", () => {
  it("fetches remaining pages in parallel batches and preserves order", async () => {
    const page = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => liveCamera(`dgtcam:${from + i}`));
    mockedGetCameras
      .mockResolvedValueOnce({ items: page(0, 100), total: 250, limit: 100, offset: 0, mode: "live" })
      .mockResolvedValueOnce({ items: page(100, 100), total: 250, limit: 100, offset: 100, mode: "live" })
      .mockResolvedValueOnce({ items: page(200, 50), total: 250, limit: 100, offset: 200, mode: "live" });

    const res = await loadAllCameras();

    expect(res.cameras).toHaveLength(250);
    expect(res.cameras[0].id).toBe("dgtcam:0");
    expect(res.cameras[100].id).toBe("dgtcam:100");
    expect(res.cameras[249].id).toBe("dgtcam:249");
    expect(res.total).toBe(250);
    expect(res.isTruncated).toBe(false);
    expect(mockedGetCameras).toHaveBeenCalledTimes(3);
  });

  it("marks the catalog as truncated when the safety cap is reached", async () => {
    mockedGetCameras.mockResolvedValue({
      items: [liveCamera("dgtcam:0")],
      total: 250,
      limit: 100,
      offset: 0,
      mode: "live",
    });

    const res = await loadAllCameras(1);

    expect(res.cameras).toHaveLength(1);
    expect(res.total).toBe(250);
    expect(res.isTruncated).toBe(true);
    expect(mockedGetCameras).toHaveBeenCalledTimes(1);
  });

  it("returns a partial catalog with the original error when a page fails", async () => {
    const page = Array.from({ length: 100 }, (_, i) => liveCamera(`dgtcam:${i}`));
    mockedGetCameras
      .mockResolvedValueOnce({ items: page, total: 150, limit: 100, offset: 0, mode: "live" })
      .mockResolvedValueOnce({
        items: [],
        total: 150,
        limit: 50,
        offset: 100,
        mode: "demo-fallback",
        error: "boom",
      });

    const res = await loadAllCameras();

    expect(res.cameras).toHaveLength(100);
    expect(res.apiError).toBe("boom");
    expect(res.isTruncated).toBe(true);
  });

  it("rejects on a pre-aborted signal without fetching", async () => {
    await expect(loadAllCameras(2000, AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
    expect(mockedGetCameras).not.toHaveBeenCalled();
  });

  it("aborts mid-pagination without demo-fallback", async () => {
    const ctrl = new AbortController();
    const page = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => liveCamera(`dgtcam:${from + i}`));
    mockedGetCameras
      .mockResolvedValueOnce({ items: page(0, 100), total: 250, limit: 100, offset: 0, mode: "live" })
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            ctrl.signal.addEventListener(
              "abort",
              () => reject(new DOMException("The operation was aborted.", "AbortError")),
              { once: true },
            );
            queueMicrotask(() => ctrl.abort());
          }),
      );
    await expect(loadAllCameras(2000, ctrl.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});


describe("matchesCameraQuery", () => {
  const cam = {
    ...liveCamera("163994"),
    id: "dgtcam:163994",
    sourceId: "163994",
    name: "M-601 · MADRID",
    road: "M-601",
    roadDestination: "MADRID",
    province: "MADRID",
    direction: "positive",
    kilometerPoint: 12.5,
  } satisfies Camera & { sourceId?: string; roadDestination?: string | null };

  it("matches by sourceId", () => {
    expect(matchesCameraQuery(cam, "163994")).toBe(true);
  });

  it("matches by internal id", () => {
    expect(matchesCameraQuery(cam, "dgtcam:163994")).toBe(true);
  });

  it("matches by kilometer point", () => {
    expect(matchesCameraQuery(cam, "12.5")).toBe(true);
  });

  it("matches integer-valued kilometer point by both forms", () => {
    const camInt = { ...cam, kilometerPoint: 24 } satisfies Camera & { sourceId?: string; roadDestination?: string | null };
    expect(matchesCameraQuery(camInt, "24")).toBe(true);
    expect(matchesCameraQuery(camInt, "24.0")).toBe(true);
  });

  it("matches by destination and direction", () => {
    expect(matchesCameraQuery(cam, "madrid")).toBe(true);
    expect(matchesCameraQuery(cam, "positive")).toBe(true);
  });

  it("returns false for no match and true for empty query", () => {
    expect(matchesCameraQuery(cam, "999999")).toBe(false);
    expect(matchesCameraQuery(cam, "")).toBe(true);
    expect(matchesCameraQuery(cam, "   ")).toBe(true);
  });
});
