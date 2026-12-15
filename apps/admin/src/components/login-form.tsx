"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AdminApiError, adminLogin } from "@/lib/api";

export function LoginForm() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      await adminLogin(username.trim(), password);
      router.push("/");
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === "rate_limited") {
        setError("Demasiados intentos. Espera unos minutos e inténtalo de nuevo.");
      } else if (err instanceof AdminApiError && err.code === "unavailable") {
        setError("Administración no disponible. Revisa la configuración del servidor.");
      } else if (err instanceof AdminApiError && err.code === "unauthorized") {
        // Generic message: never reveal whether the user or the password failed.
        setError("Credenciales no válidas.");
      } else if (err instanceof AdminApiError) {
        setError(err.message || "No se pudo iniciar sesión.");
      } else {
        setError("No se pudo iniciar sesión. Inténtalo de nuevo.");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate={false}>
      <div>
        <label htmlFor="admin-username" className="mb-1.5 block text-sm font-medium text-text-secondary">
          Usuario
        </label>
        <input
          id="admin-username"
          name="username"
          type="text"
          autoComplete="username"
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="w-full rounded-lg border border-border bg-surface-raised px-3 py-2.5 text-sm text-text-primary placeholder:text-text-secondary/60 focus:border-brand focus:outline-none"
          placeholder="admin"
        />
      </div>
      <div>
        <label htmlFor="admin-password" className="mb-1.5 block text-sm font-medium text-text-secondary">
          Contraseña
        </label>
        <input
          id="admin-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-lg border border-border bg-surface-raised px-3 py-2.5 text-sm text-text-primary placeholder:text-text-secondary/60 focus:border-brand focus:outline-none"
        />
      </div>
      {error ? (
        <p role="alert" className="rounded-lg border border-critical/30 bg-critical/10 px-3 py-2 text-sm text-critical">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-[#0B0E12] transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        {pending ? "Verificando…" : "Entrar"}
      </button>
    </form>
  );
}
