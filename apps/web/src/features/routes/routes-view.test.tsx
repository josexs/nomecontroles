/** @vitest-environment jsdom */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlaceField } from "./routes-view";
import { getPlaces } from "@/lib/routing";

vi.mock("maplibre-gl", () => ({
  default: {
    Map: vi.fn(),
    NavigationControl: vi.fn(),
    AttributionControl: vi.fn(),
  },
}));

vi.mock("@/lib/routing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/routing")>();
  return { ...actual, getPlaces: vi.fn() };
});

const mockedGetPlaces = vi.mocked(getPlaces);

function Harness() {
  const [text, setText] = useState("");
  return <PlaceField label="Origen" text={text} onText={setText} place={null} onPick={() => undefined} />;
}

describe("PlaceField cold-start recovery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockedGetPlaces.mockResolvedValue({ items: [], error: "down" });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("retries failed locality searches automatically with a bounded budget", async () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("Origen: escribe para buscar localidades"), { target: { value: "Móstoles" } });

    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(mockedGetPlaces).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Seguimos reintentando automáticamente/)).toBeInTheDocument();

    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(mockedGetPlaces).toHaveBeenCalledTimes(2);

    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(mockedGetPlaces).toHaveBeenCalledTimes(3);

    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(mockedGetPlaces).toHaveBeenCalledTimes(3);
    expect(screen.getByText(/Pulsa Reintentar o escribe otra localidad/)).toBeInTheDocument();
  });
});
