import { describe, expect, it } from "vitest";
import {
  CAMERA_FAVORITES_STORAGE_KEY,
  cameraMatchesFavorite,
  getCameraFavoriteAliases,
  getCameraFavoriteId,
  isCameraFavorite,
  parseCameraFavoriteIds,
  readCameraFavoriteIds,
  serializeCameraFavoriteIds,
  toggleCameraFavorite,
  toggleCameraFavoriteId,
  writeCameraFavoriteIds,
} from "./camera-favorites";

describe("camera-favorites storage", () => {
  it("returns sourceId as preferred identifier and falls back to id", () => {
    expect(getCameraFavoriteId({ sourceId: "163994", id: "dgtcam:163994" })).toBe("163994");
    expect(getCameraFavoriteId({ id: "dgtcam:163994" })).toBe("dgtcam:163994");
    expect(getCameraFavoriteId({ sourceId: "  163994  " })).toBe("163994");
    expect(getCameraFavoriteId({})).toBeNull();
    expect(getCameraFavoriteId(null)).toBeNull();
  });

  it("adds and removes favorites without duplicates", () => {
    const added = toggleCameraFavoriteId([], "163994");
    expect(added).toEqual(["163994"]);
    expect(toggleCameraFavoriteId(added, "163994")).toEqual([]);
    expect(toggleCameraFavoriteId(["163994", "163994", "161042"], "161042")).toEqual(["163994"]);
  });

  it("ignores empty ids when toggling", () => {
    expect(toggleCameraFavoriteId(["163994"], "")).toEqual(["163994"]);
    expect(toggleCameraFavoriteId(["163994"], "   ")).toEqual(["163994"]);
    expect(toggleCameraFavoriteId(["163994"], null)).toEqual(["163994"]);
  });

  it("serializes and parses v1 payload", () => {
    const raw = serializeCameraFavoriteIds(["163994", "163994", "161042"]);
    expect(raw).toBe(JSON.stringify({ v: 1, ids: ["163994", "161042"] }));
    expect(parseCameraFavoriteIds(raw)).toEqual(["163994", "161042"]);
  });

  it("supports legacy array payload and normalizes values", () => {
    expect(parseCameraFavoriteIds('["163994","163994","", " 161042 "]')).toEqual(["163994", "161042"]);
  });

  it("handles corrupt or incompatible data safely", () => {
    expect(parseCameraFavoriteIds("not-json")).toEqual([]);
    expect(parseCameraFavoriteIds('{"v":2,"ids":["x"]}')).toEqual([]);
    expect(parseCameraFavoriteIds('{"v":1,"ids":[1,2]}')).toEqual([]);
    expect(parseCameraFavoriteIds("null")).toEqual([]);
  });

  it("reads/writes through a storage-like object and is SSR-safe without storage", () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
    };
    expect(readCameraFavoriteIds(null)).toEqual([]);
    expect(writeCameraFavoriteIds(["163994"], null)).toEqual(["163994"]);
    expect(writeCameraFavoriteIds(["163994", "163994"], storage)).toEqual(["163994"]);
    expect(readCameraFavoriteIds(storage)).toEqual(["163994"]);
    expect(mem.get(CAMERA_FAVORITES_STORAGE_KEY)).toContain('"v":1');
  });

  it("checks favorite membership", () => {
    expect(isCameraFavorite(["163994"], "163994")).toBe(true);
    expect(isCameraFavorite(["163994"], "161042")).toBe(false);
    expect(isCameraFavorite(["163994"], null)).toBe(false);
  });

  it("matches canonical and legacy prefixed camera identifiers", () => {
    const camera = { sourceId: "1667", id: "dgtcam:1667" };
    expect(getCameraFavoriteAliases(camera)).toEqual(["1667", "dgtcam:1667"]);
    expect(cameraMatchesFavorite(["1667"], camera)).toBe(true);
    expect(cameraMatchesFavorite(["dgtcam:1667"], camera)).toBe(true);
    expect(cameraMatchesFavorite(["dgtcam:1668"], camera)).toBe(false);
  });

  it("stores the canonical sourceId but removes every alias when unfavoriting", () => {
    const camera = { sourceId: "1667", id: "dgtcam:1667" };
    expect(toggleCameraFavorite([], camera)).toEqual(["1667"]);
    expect(toggleCameraFavorite(["dgtcam:1667"], camera)).toEqual([]);
    expect(toggleCameraFavorite(["dgtcam:1667", "1667", "1668"], camera)).toEqual(["1668"]);
  });
});
