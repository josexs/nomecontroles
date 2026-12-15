import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Lock } from "lucide-react";
import { AdminApiError, adminMe } from "@/lib/api";
import { LoginForm } from "@/components/login-form";

export const metadata = {
  title: "Entrar",
};

export const dynamic = "force-dynamic";

function LoginErrorPanel({ message }: { message: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div role="alert" className="w-full max-w-sm rounded-xl border border-critical/30 bg-critical/10 p-6 sm:p-8">
        <h1 className="font-display text-lg font-semibold">No se pudo comprobar la sesión</h1>
        <p className="mt-2 text-sm text-text-secondary">
          {message} Comprueba que el backend está en marcha y recarga la página.
        </p>
        <Link
          href="/login"
          className="mt-4 inline-block rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium hover:border-brand"
        >
          Reintentar
        </Link>
      </div>
    </main>
  );
}

function errorMessage(err: unknown): string {
  return err instanceof AdminApiError ? err.message : "Error inesperado al contactar con la API.";
}

export default async function LoginPage() {
  // Already authenticated (valid backend session) → straight to the panel.
  // NOTE: `redirect()` is implemented by throwing, so it must run OUTSIDE
  // the try/catch below: catching it would swallow the navigation. Only
  // session-validation errors are caught here.
  const cookieHeader = (await cookies()).toString();
  let authenticated = false;
  let authError: unknown = null;
  try {
    await adminMe(cookieHeader);
    authenticated = true;
  } catch (err) {
    // Only a missing/invalid session means "show the form". Config,
    // network, or backend errors must stay visible (same rule as dashboard).
    if (err instanceof AdminApiError && err.code === "unauthorized") {
      authenticated = false;
    } else {
      authError = err;
    }
  }
  if (authenticated) redirect("/");
  if (authError) return <LoginErrorPanel message={errorMessage(authError)} />;

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-6 sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand/15 text-brand">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="font-display text-lg font-semibold tracking-tight">Admin Nomecontroles</h1>
            <p className="text-xs text-text-secondary">Acceso privado de operación</p>
          </div>
        </div>
        <LoginForm />
        <p className="mt-6 text-xs leading-relaxed text-text-secondary">
          La sesión es privada y expira automáticamente. Nunca compartas tus credenciales.
        </p>
      </div>
    </main>
  );
}
