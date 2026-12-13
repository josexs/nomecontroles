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
    const note = tileProviderNote();
    expect(note).toMatch(/teselas/);
    expect(note).toMatch(/aproximada/);
    expect(note).toMatch(/nunca.*exactas/i);
    expect(note.toLowerCase()).not.toMatch(/coordenadas exactas.*(recibe|env[ií]a)/);
  });

  it("never names a host as the confirmed tile recipient", () => {
    // A MapLibre style may pull tiles from other domains than its own
    // host, so no hostname may be presented as the verified recipient.
    const note = tileProviderNote();
    expect(note).not.toMatch(/openfreemap/i);
    expect(note).not.toMatch(/https?:\/\//);
    expect(note).toMatch(/servicios cartográficos/);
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
