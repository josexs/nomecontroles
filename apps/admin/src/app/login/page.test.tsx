import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/login/page";
import { AdminApiError } from "@/lib/api";

const { mockMe } = vi.hoisted(() => ({
  mockMe: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...((await importOriginal()) as object),
  adminMe: mockMe,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => "nome_admin_session=abc" }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  redirect: (url: string) => {
    const err = new Error(`NEXT_REDIRECT ${url}`);
    (err as Error & { digest?: string }).digest = "NEXT_REDIRECT";
    throw err;
  },
}));

beforeEach(() => {
  mockMe.mockReset();
});

describe("LoginPage", () => {
  it("redirects to the dashboard with a valid session", async () => {
    mockMe.mockResolvedValue({ username: "admin" });
    await expect(LoginPage()).rejects.toThrow(/NEXT_REDIRECT \//);
    expect(mockMe).toHaveBeenCalledTimes(1);
  });

  it("shows the form with an invalid session", async () => {
    mockMe.mockRejectedValue(new AdminApiError(401, "unauthorized", "Sesión no válida"));
    render(await LoginPage());
    expect(await screen.findByLabelText("Usuario")).toBeInTheDocument();
    expect(screen.getByLabelText("Contraseña")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Entrar" })).toBeInTheDocument();
  });

  it("shows a visible error (no login form) when the API is unreachable/misconfigured", async () => {
    mockMe.mockRejectedValue(new AdminApiError(0, "unavailable", "No se pudo contactar con la API"));
    render(await LoginPage());
    // Config/network/backend errors must stay visible: do not fall through to
    // the login form (which would hide the real problem).
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText(/No se pudo comprobar la sesión/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Usuario")).not.toBeInTheDocument();
  });
});
