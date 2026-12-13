import { describe, expect, it, vi } from "vitest";

import {
  GPS_PRIVACY_NOTE,
  tileProviderNote,
  requestGeolocation,
  type GeoProvider,
} from "./geolocation";

/**
 * The privacy wording is a correctness requirement, not marketing copy:
 * the GPS note must never claim the coordinates leave the browser toward
 * no one at all (map tiles inherently reveal the approximate viewed zone),
 * and the tile note must disclose exactly that — without upgrading it to
 * exact-coordinate sharing.
 */
describe("privacy disclosure wording", () => {
  it("states GPS coordinates never reach our services or storage", () => {
    expect(GPS_PRIVACY_NOTE).toMatch(/no se envían a nuestra API/i);
    expect(GPS_PRIVACY_NOTE).toMatch(/ni se guardan|no se guardan|no se almacenan/i);
  });

  it("avoids absolute claims that tiles would contradict", () => {
    const absolute = ["no sale de este navegador", "never sent anywhere", "never transmitted", "nadie"];
    for (const phrase of absolute) {
      expect(GPS_PRIVACY_NOTE.toLowerCase()).not.toContain(phrase);
    }
  });

  it("discloses approximate zone inference without claiming exact sharing", () => {
    for (const note of [
      tileProviderNote(undefined),
      tileProviderNote("https://tiles.openfreemap.org/styles/dark"),
      tileProviderNote("https://tiles.example.com/style.json"),
      tileProviderNote("not a url"),
    ]) {
      expect(note).toMatch(/aproximada/);
      expect(note).toMatch(/nunca.*exactas/i);
      expect(note.toLowerCase()).not.toMatch(/coordenadas exactas.*(recibe|env[ií]a)/);
    }
  });

  it("names OpenFreeMap for the default style", () => {
    expect(tileProviderNote(undefined)).toMatch(/proveedor cartográfico/);
    expect(tileProviderNote("https://tiles.openfreemap.org/styles/dark")).toMatch(/OpenFreeMap/);
    expect(tileProviderNote("https://tiles.openfreemap.org/styles/dark")).not.toMatch(/configurado/);
  });

  it("uses a generic wording with the real host for custom styles", () => {
    const note = tileProviderNote("https://tiles.example.com/style.json");
    expect(note).toMatch(/proveedor cartográfico configurado \(tiles\.example\.com\)/);
    expect(note).not.toMatch(/OpenFreeMap/);
  });

  it("falls back to generic wording when the style cannot be identified", () => {
    expect(tileProviderNote("not a url")).toBe(tileProviderNote(undefined));
    expect(tileProviderNote("")).toBe(tileProviderNote(undefined));
  });
});

describe("geolocation performs no network or persistence", () => {
  it("resolves a fix without calling fetch or touching storage", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const provider: GeoProvider = {
      getCurrentPosition: (ok) => ok({ coords: { latitude: 40.41, longitude: -3.7, accuracy: 25 } }),
    };
    const fix = await requestGeolocation(10000, provider);
    expect(fix).toEqual({ lat: 40.41, lng: -3.7, accuracy: 25 });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    expect(globalThis.localStorage).toBeUndefined();
  });
});
