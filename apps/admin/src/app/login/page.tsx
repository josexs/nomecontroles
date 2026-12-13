import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Lock } from "lucide-react";
import { adminMe } from "@/lib/api";
import { LoginForm } from "@/components/login-form";

export const metadata = {
  title: "Entrar",
};

export default async function LoginPage() {
  // Already authenticated (valid backend session) → straight to the panel.
  // NOTE: `redirect()` is implemented by throwing, so it must run OUTSIDE
  // the try/catch below: catching it would swallow the navigation. Only
  // session-validation errors are caught here.
  const cookieHeader = (await cookies()).toString();
  let authenticated = false;
  try {
    await adminMe(cookieHeader);
    authenticated = true;
  } catch {
    // No valid session (or unreachable API): fall through to the form.
    authenticated = false;
  }
  if (authenticated) redirect("/");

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
