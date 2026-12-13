import { describe, expect, it } from "vitest";

import { RouteMapController, type MapClickEvent, type RouteMapInstance } from "./route-map";

class FakeSource {
  data: unknown = null;
  setCount = 0;
  setData(data: unknown): void {
    this.data = data;
    this.setCount += 1;
  }
}

class FakeMap implements RouteMapInstance {
  sources = new Map<string, FakeSource>();
  layers: unknown[] = [];
  loadHandlers: Array<() => void> = [];
  clickHandlers = new Map<string, Array<(e: MapClickEvent) => void>>();
  removed = 0;
  eased: unknown[] = [];
  fitted: unknown[] = [];
  on(event: "load" | "click", layerOrCb: string | (() => void) | ((e: MapClickEvent) => void), cb?: (e: MapClickEvent) => void): void {
    if (event === "load") {
      this.loadHandlers.push(layerOrCb as () => void);
      return;
    }
    const layer = layerOrCb as string;
    const list = this.clickHandlers.get(layer) ?? [];
    list.push(cb as (e: MapClickEvent) => void);
    this.clickHandlers.set(layer, list);
  }
  off(): void {
    // Disposal removes the whole map; per-listener off is unnecessary.
  }
  addSource(id: string): void {
    if (this.sources.has(id)) throw new Error(`duplicate source ${id}`);
    this.sources.set(id, new FakeSource());
  }
  addLayer(opts: unknown): void {
    this.layers.push(opts);
  }
  getSource(id: string): unknown {
    return this.sources.get(id);
  }
  easeTo(opts: unknown): void {
    this.eased.push(opts);
  }
  fitBounds(bounds: unknown, opts?: unknown): void {
    this.fitted.push([bounds, opts]);
  }
  remove(): void {
    this.removed += 1;
  }
  fireLoad(): void {
    for (const fn of this.loadHandlers) fn();
  }
  fireClick(layer: string, id: string): void {
    for (const fn of this.clickHandlers.get(layer) ?? []) {
      fn({ features: [{ properties: { id } }] });
    }
  }
}

function setup() {
  const controller = new RouteMapController();
  const maps: FakeMap[] = [];
  const factory = () => {
    const m = new FakeMap();
    maps.push(m);
    return m;
  };
  const selected: Array<{ kind: string; id: string }> = [];
  const ready: boolean[] = [];
  const container = {} as HTMLElement;
  return { controller, maps, factory, selected, ready, container };
}

describe("RouteMapController lifecycle", () => {
  it("1. first route: data before load is stored, sources/layers only on load", () => {
    const { controller, maps, factory, selected, ready, container } = setup();
    controller.attach(container, "style", factory, {
      onSelect: (kind, id) => selected.push({ kind, id }),
      onReady: (r) => ready.push(r),
    });
    // Data pushed before the style loads: no throw, nothing applied yet.
    controller.setRouteData([[-3.7, 40.4], [-0.37, 39.46]]);
    controller.setCorridorData({ incidents: [{ lng: -2, lat: 40, id: "i1" }], cameras: [], controls: [] });
    expect(maps).toHaveLength(1);
    expect(maps[0].sources.size).toBe(0);
    expect(maps[0].layers).toHaveLength(0);
    expect(ready).toEqual([false]);
    // Style load: single source/layer setup + pending data applied.
    maps[0].fireLoad();
    expect(maps[0].sources.size).toBe(4);
    expect(maps[0].layers).toHaveLength(11);
    expect(ready).toEqual([false, true]);
    expect(controller.ready).toBe(true);
  });

  it("2. second route without unmount: old instance disposed, new one earns its own load", () => {
    const { controller, maps, factory, ready, container } = setup();
    const cbs = { onSelect: () => {}, onReady: (r: boolean) => ready.push(r) };
    controller.attach(container, "s", factory, cbs);
    maps[0].fireLoad();
    expect(controller.ready).toBe(true);
    // Re-attach (e.g. container remount): previous instance removed exactly once.
    controller.attach(container, "s", factory, cbs);
    expect(maps[0].removed).toBe(1);
    expect(maps).toHaveLength(2);
    expect(controller.ready).toBe(false);
    expect(ready[ready.length - 1]).toBe(false);
    // New instance applies nothing before its own load…
    expect(maps[1].sources.size).toBe(0);
    maps[1].fireLoad();
    expect(maps[1].sources.size).toBe(4);
    expect(controller.ready).toBe(true);
    // …and the stale load of the old instance cannot mark anything ready.
    maps[0].fireLoad();
    expect(maps[0].removed).toBe(1);
    expect(controller.ready).toBe(true);
  });

  it("3. third route: epochs keep instances independent", () => {
    const { controller, maps, factory, container } = setup();
    const cbs = { onSelect: () => {}, onReady: () => {} };
    for (let i = 0; i < 3; i++) {
      controller.attach(container, "s", factory, cbs);
      maps[i].fireLoad();
      expect(controller.ready).toBe(true);
    }
    expect(maps).toHaveLength(3);
    expect(maps[0].removed).toBe(1);
    expect(maps[1].removed).toBe(1);
    expect(maps[2].removed).toBe(0);
    expect(maps[2].sources.size).toBe(4);
  });

  it("4. route and corridor updates flow to the ready map; disposal is final and idempotent", () => {
    const { controller, maps, factory, ready, container } = setup();
    controller.attach(container, "s", factory, { onSelect: () => {}, onReady: (r) => ready.push(r) });
    maps[0].fireLoad();
    controller.setRouteData([[-3.7, 40.4], [-0.37, 39.46]]);
    controller.setCorridorData({ incidents: [{ lng: -2, lat: 40, id: "i1" }], cameras: [{ lng: -1, lat: 41, id: "c1" }], controls: [] });
    const routeSrc = maps[0].sources.get("route-src")!;
    const incSrc = maps[0].sources.get("route-incidents-src")!;
    expect(routeSrc.setCount).toBe(1);
    expect(incSrc.setCount).toBe(1);
    controller.dispose();
    expect(maps[0].removed).toBe(1);
    expect(controller.ready).toBe(false);
    // Post-disposal updates are no-ops, and double disposal is safe.
    controller.setRouteData([[-3.7, 40.4], [-0.37, 39.46]]);
    controller.dispose();
    expect(maps[0].removed).toBe(1);
    expect(routeSrc.setCount).toBe(1);
    expect(ready[ready.length - 1]).toBe(false);
  });

  it("5. selection listeners fire once per click and never duplicate", () => {
    const { controller, maps, factory, selected, container } = setup();
    const cbs = { onSelect: (kind: string, id: string) => selected.push({ kind, id }), onReady: () => {} };
    controller.attach(container, "s", factory, cbs);
    maps[0].fireLoad();
    controller.attach(container, "s", factory, cbs);
    maps[1].fireLoad();
    // Exactly one listener per layer on the live instance (no duplication).
    expect(maps[1].clickHandlers.get("r-ctl-points")).toHaveLength(1);
    expect(maps[1].clickHandlers.get("r-inc-points")).toHaveLength(1);
    expect(maps[1].clickHandlers.get("r-cam-points")).toHaveLength(1);
    maps[1].fireClick("r-ctl-points", "dgrad:x");
    expect(selected).toEqual([{ kind: "control", id: "dgrad:x" }]);
  });

  it("6. focus and fitTo only drive a ready instance", () => {
    const { controller, maps, factory, container } = setup();
    controller.attach(container, "s", factory, { onSelect: () => {}, onReady: () => {} });
    // Before load: camera moves are dropped, never throw.
    controller.focus(-2, 40);
    controller.fitTo([[-3.7, 40.4], [-0.37, 39.46]]);
    expect(maps[0].eased).toEqual([]);
    expect(maps[0].fitted).toEqual([]);
    maps[0].fireLoad();
    controller.focus(-2, 40);
    controller.fitTo([[-3.7, 40.4], [-0.37, 39.46]]);
    expect(maps[0].eased).toHaveLength(1);
    expect(maps[0].fitted).toHaveLength(1);
    controller.dispose();
    controller.focus(-2, 40);
    expect(maps[0].eased).toHaveLength(1);
  });
});
