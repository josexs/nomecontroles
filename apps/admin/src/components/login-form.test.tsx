import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LoginForm } from "@/components/login-form";

const push = vi.fn();
const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));

function mockFetchOnce(status: number, body: unknown) {
  global.fetch = vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })) as never;
}

beforeEach(() => {
  push.mockClear();
  refresh.mockClear();
});

describe("LoginForm", () => {
  it("renders user and password fields", () => {
    render(<LoginForm />);
    expect(screen.getByLabelText("Usuario")).toBeInTheDocument();
    expect(screen.getByLabelText("Contraseña")).toHaveAttribute("type", "password");
  });

  it("navigates to the panel on valid credentials", async () => {
    mockFetchOnce(200, { data: { username: "admin" } });
    render(<LoginForm />);
    fireEvent.change(screen.getByLabelText("Usuario"), { target: { value: "admin" } });
    fireEvent.change(screen.getByLabelText("Contraseña"), { target: { value: "correct" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });

  it("shows a generic error on invalid credentials without naming the cause", async () => {
    mockFetchOnce(401, { error: { code: "http_error", message: "Invalid credentials" } });
    render(<LoginForm />);
    fireEvent.change(screen.getByLabelText("Usuario"), { target: { value: "admin" } });
    fireEvent.change(screen.getByLabelText("Contraseña"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Credenciales no válidas.");
    expect(push).not.toHaveBeenCalled();
  });

  it("explains rate limiting distinctly from bad credentials", async () => {
    mockFetchOnce(429, { error: { code: "http_error", message: "Too many login attempts" } });
    render(<LoginForm />);
    fireEvent.change(screen.getByLabelText("Usuario"), { target: { value: "admin" } });
    fireEvent.change(screen.getByLabelText("Contraseña"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Demasiados intentos");
  });
});
