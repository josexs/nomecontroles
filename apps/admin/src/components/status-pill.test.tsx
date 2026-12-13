import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusPill } from "@/components/status-pill";

describe("StatusPill", () => {
  it.each([
    ["ok", "Correcto"],
    ["degraded", "Degradado"],
    ["unknown", "Desconocido"],
    ["error", "Error"],
  ] as const)("communicates %s as text, not color alone", (state, label) => {
    render(<StatusPill state={state} />);
    const pill = screen.getByRole("status");
    expect(pill).toHaveTextContent(label);
  });

  it("appends the detail when provided", () => {
    render(<StatusPill state="ok" detail="12 ms" />);
    expect(screen.getByRole("status")).toHaveTextContent("Correcto");
    expect(screen.getByRole("status")).toHaveTextContent("12 ms");
  });
});
