/** @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BackendRecovery } from "./backend-recovery";
import { useBackendWakeup } from "./use-backend-wakeup";

const routerMock = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

vi.mock("./use-backend-wakeup", () => ({
  useBackendWakeup: vi.fn(),
}));

const mockedUseBackendWakeup = vi.mocked(useBackendWakeup);

function mockBackendStatus(status: "waking" | "ready" | "error") {
  mockedUseBackendWakeup.mockReturnValue({
    status,
    attempt: 0,
    canRetry: status === "error",
    reason: undefined,
    retry: vi.fn(),
  });
}

describe("BackendRecovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refreshes automatically once when the data endpoint is ready and still allows manual refresh", () => {
    mockBackendStatus("waking");
    const { rerender } = render(<BackendRecovery enabled />);
    expect(routerMock.refresh).not.toHaveBeenCalled();

    mockBackendStatus("ready");
    rerender(<BackendRecovery enabled />);
    expect(routerMock.refresh).toHaveBeenCalledTimes(1);

    rerender(<BackendRecovery enabled />);
    expect(routerMock.refresh).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Actualizar datos" }));
    expect(routerMock.refresh).toHaveBeenCalledTimes(2);
  });
});
