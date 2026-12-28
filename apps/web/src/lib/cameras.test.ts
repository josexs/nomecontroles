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
import { cameraPositionDetails, detectPossibleCameraDuplicates, loadAllCameras, loadCameras } from "./cameras";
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

describe("cameraPositionDetails", () => {
  it("uses the real DGT code to distinguish same-kilometre cameras", () => {
    const camera = {
      ...liveCamera("dgtcam:870"),
      sourceId: "870",
      kilometerPoint: 3.9,
      direction: "both",
    } as Camera;
    expect(cameraPositionDetails(camera)).toEqual(["km 3,9", "Ambos sentidos", "Código DGT 870"]);
  });
});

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

  it("removes exact repeated camera records caused by overlapping pages", async () => {
    const page = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => liveCamera(`dgtcam:${from + i}`));
    mockedGetCameras
      .mockResolvedValueOnce({ items: page(0, 100), total: 150, limit: 100, offset: 0, mode: "live" })
      .mockResolvedValueOnce({ items: [liveCamera("dgtcam:99"), ...page(100, 49)], total: 150, limit: 100, offset: 100, mode: "live" });

    const res = await loadAllCameras();
    expect(res.cameras).toHaveLength(149);
    expect(res.cameras.filter((camera) => camera.id === "dgtcam:99")).toHaveLength(1);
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


describe("detectPossibleCameraDuplicates", () => {
  it("keeps distinct IDs as candidates only when no coords and same normalized label", () => {
    const a = { ...liveCamera("c1"), geometry: undefined, name: "A-1 · Madrid", road: "A-1" };
    const b = { ...liveCamera("c2"), geometry: undefined, name: "A-1 · MADRID", road: "A-1" };
    const c = { ...liveCamera("c3"), geometry: undefined, name: "A-2 · MADRID", road: "A-2" };
    const r = detectPossibleCameraDuplicates([a, b, c]);
    expect(r.groups).toBe(1);
    expect(r.records).toBe(2);
    expect(r.byId["c1"]).toBeTruthy();
    expect(r.byId["c3"]).toBeUndefined();
  });

  it("does not flag same label when coordinates are present", () => {
    const a = { ...liveCamera("c1"), name: "A-1 · MADRID", road: "A-1" }; // has geometry
    const b = { ...liveCamera("c2"), name: "A-1 · MADRID", road: "A-1" };
    const r = detectPossibleCameraDuplicates([a, b]);
    expect(r.groups).toBe(0);
    expect(r.records).toBe(0);
  });

  it("does not group across different sources", () => {
    const a = { ...liveCamera("c1"), geometry: undefined, name: "A-1 · MADRID", road: "A-1", source: { name: "S1", kind: "official" as const } };
    const b = { ...liveCamera("c2"), geometry: undefined, name: "A-1 · MADRID", road: "A-1", source: { name: "S2", kind: "official" as const } };
    const r = detectPossibleCameraDuplicates([a, b]);
    expect(r.groups).toBe(0);
  });

  it("does not flag valid Point geometry as no-coords candidate", () => {
    const a = { ...liveCamera("c1"), geometry: { type: "Point" as const, coordinates: [-3.7, 40.4] }, name: "A-1 · MADRID", road: "A-1" };
    const b = { ...liveCamera("c2"), geometry: { type: "Point" as const, coordinates: [-3.7, 40.4] }, name: "A-1 · MADRID", road: "A-1" };
    const r = detectPossibleCameraDuplicates([a, b]);
    expect(r.groups).toBe(0);
  });

  it("treats missing geometry as no-coords (candidate only with other criteria)", () => {
    const a = { ...liveCamera("c1"), geometry: undefined, name: "A-1 · MADRID", road: "A-1" };
    const b = { ...liveCamera("c2"), geometry: undefined, name: "A-1 · MADRID", road: "A-1" };
    const r = detectPossibleCameraDuplicates([a, b]);
    expect(r.groups).toBe(1);
  });

  it("treats malformed geometry as no-coords", () => {
    const a = { ...liveCamera("c1"), geometry: { type: "Point", coordinates: ["x", "y"] } as unknown as import("@/types/traffic").GeoJSONGeometry, name: "A-1 · MADRID", road: "A-1" };
    const b = { ...liveCamera("c2"), geometry: { type: "Point", coordinates: [999, 999] } as unknown as import("@/types/traffic").GeoJSONGeometry, name: "A-1 · MADRID", road: "A-1" };
    const r = detectPossibleCameraDuplicates([a, b]);
    expect(r.groups).toBe(1);
  });

  it("does not create a group when ID is missing", () => {
    const a = { ...liveCamera(""), id: "", sourceId: "", geometry: undefined, name: "A-1 · MADRID", road: "A-1" } as unknown as ReturnType<typeof liveCamera>;
    const b = { ...liveCamera("c2"), geometry: undefined, name: "A-1 · MADRID", road: "A-1" };
    const r = detectPossibleCameraDuplicates([a, b]);
    expect(r.groups).toBe(0);
  });

  it("does not inflate group when IDs are repeated", () => {
    const a = { ...liveCamera("c1"), geometry: undefined, name: "A-1 · MADRID", road: "A-1" };
    const a2 = { ...liveCamera("c1"), geometry: undefined, name: "A-1 · MADRID", road: "A-1" };
    const r = detectPossibleCameraDuplicates([a, a2]);
    expect(r.groups).toBe(0);
    expect(r.records).toBe(0);
  });
});


describe("P0.3 no-collapse", () => {
  it("loadAllCameras keeps both records with same label/no coords/different IDs", async () => {
    const a = { ...liveCamera("dgtcam:1"), geometry: undefined, name: "A-1 · MADRID", road: "A-1" };
    const b = { ...liveCamera("dgtcam:2"), geometry: undefined, name: "A-1 · MADRID", road: "A-1" };
    mockedGetCameras.mockResolvedValue({ items: [a, b], total: 2, limit: 100, offset: 0, mode: "live" });
    const res = await loadAllCameras();
    expect(res.cameras).toHaveLength(2);
    expect(res.total).toBe(2); // total origen conservado
    expect(res.possibleDuplicates?.records).toBe(2);
  });

  it("loadCameras (paged) also keeps candidates and reports diagnostics", async () => {
    const a = { ...liveCamera("dgtcam:1"), geometry: undefined, name: "A-1 · MADRID", road: "A-1" };
    const b = { ...liveCamera("dgtcam:2"), geometry: undefined, name: "A-1 · MADRID", road: "A-1" };
    mockedGetCameras.mockResolvedValue({ items: [a, b], total: 2, limit: 50, offset: 0, mode: "live" });
    const res = await loadCameras({});
    expect(res.cameras).toHaveLength(2);
    expect(res.total).toBe(2);
    expect(res.possibleDuplicates?.groups).toBe(1);  });
});
