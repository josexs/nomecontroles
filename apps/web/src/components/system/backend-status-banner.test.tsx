/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BackendStatusBanner } from "./backend-status-banner";

describe("BackendStatusBanner", () => {
  it("explains the cold-start wait and exposes retry after automatic checks finish", () => {
    const retry = vi.fn();
    const { rerender } = render(<BackendStatusBanner status="waking" onRetry={retry} canRetry={false} />);
    expect(screen.getByText("El servicio de datos se está iniciando")).toBeInTheDocument();
    expect(screen.getByText(/Puede tardar hasta un minuto/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reintentar" })).not.toBeInTheDocument();

    rerender(<BackendStatusBanner status="error" onRetry={retry} canRetry />);
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
  });
});
