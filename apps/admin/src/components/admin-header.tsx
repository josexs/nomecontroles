"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { LogoutButton } from "@/components/logout-button";

export function AdminHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  const pathname = usePathname();
  const link = (href: string, label: string) => {
    const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
          active ? "bg-surface-raised text-text-primary" : "text-text-secondary hover:text-text-primary"
        }`}
      >
        {label}
      </Link>
    );
  };

  return (
    <header className="mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand/15 text-brand">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight">{title}</h1>
            {subtitle ? <p className="text-xs text-text-secondary">{subtitle}</p> : null}
          </div>
        </div>
        <LogoutButton />
      </div>
      <nav aria-label="Administración" className="mt-4 flex gap-1 rounded-xl border border-border bg-surface p-1">
        {link("/", "Panel")}
        {link("/ingestas", "Ingestas")}
      </nav>
    </header>
  );
}
