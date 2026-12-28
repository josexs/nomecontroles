import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[55vh] max-w-[900px] flex-col items-center justify-center px-4 py-14 text-center sm:px-6">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand">Error 404</p>
      <h1 className="mt-4 font-display text-3xl font-semibold tracking-tight text-text-primary sm:text-4xl">No encontramos esta página</h1>
      <p className="mt-3 max-w-lg text-sm leading-relaxed text-text-secondary">La dirección puede haber cambiado o no existir.</p>
      <Link href="/" className="mt-7 inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-[#14110F] transition-colors hover:bg-brand-soft">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver al inicio
      </Link>
    </div>
  );
}
