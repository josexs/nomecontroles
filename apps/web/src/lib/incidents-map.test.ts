import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    getIncidents: vi.fn(),
    getSourceStatus: vi.fn(),
  };
});

import { getIncidents } from "./api";
import { loadAllIncidentsForMap } from "./incidents";

const mockedGetIncidents = vi.mocked(getIncidents);

function incident(id: string) {
  return {
    id,
    road: "A-6",
    title: `Incident ${id}`,
    description: "",
    location: "",
    province: "",
    severity: "unknown" as const,
    status: "active" as const,
    category: "unknown" as const,
    reportedAt: null,
    updatedAt: null,
    source: { name: "DGT", kind: "official" as const },
    freshness: "live" as const,
  };
}

afterEach(() => vi.clearAllMocks());

describe("loadAllIncidentsForMap", () => {
  it("loads subsequent pages until the reported total is reached", async () => {
    const firstPage = Array.from({ length: 100 }, (_, i) => incident(String(i)));
    const secondPage = Array.from({ length: 50 }, (_, i) => incident(String(i + 100)));
    mockedGetIncidents
      .mockResolvedValueOnce({ items: firstPage, total: 150, limit: 100, offset: 0, mode: "live" })
      .mockResolvedValueOnce({ items: secondPage, total: 150, limit: 100, offset: 100, mode: "live" });

    const result = await loadAllIncidentsForMap();

    expect(result.incidents).toHaveLength(150);
    expect(result.total).toBe(150);
    expect(result.isTruncated).toBe(false);
    expect(mockedGetIncidents).toHaveBeenNthCalledWith(2, { lifecycle: "current", limit: 100, offset: 100, signal: undefined, timeoutMs: 12000 });
  });

  it("marks the map data as truncated when the safety cap is reached", async () => {
    const firstPage = Array.from({ length: 100 }, (_, i) => incident(String(i)));
    mockedGetIncidents.mockResolvedValue({
      items: firstPage,
      total: 250,
      limit: 100,
      offset: 0,
      mode: "live",
    });

    const result = await loadAllIncidentsForMap(100);

    expect(result.incidents).toHaveLength(100);
    expect(result.total).toBe(250);
    expect(result.isTruncated).toBe(true);
    expect(mockedGetIncidents).toHaveBeenCalledTimes(1);
  });

  it("rejects on a pre-aborted signal without fetching", async () => {
    await expect(loadAllIncidentsForMap(5000, AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
    expect(mockedGetIncidents).not.toHaveBeenCalled();
  });

  it("aborts mid-pagination without demo-fallback", async () => {
    const ctrl = new AbortController();
    const firstPage = Array.from({ length: 100 }, (_, i) => incident(String(i)));
    mockedGetIncidents
      .mockResolvedValueOnce({ items: firstPage, total: 150, limit: 100, offset: 0, mode: "live" })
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
    await expect(loadAllIncidentsForMap(5000, ctrl.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});
