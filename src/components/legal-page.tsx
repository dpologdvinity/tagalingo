/**
 * Shared frame for the public legal pages (/privacy, /terms): logo, a "Draft" banner, title, last-updated date.
 *
 * The banner stays until the owner has had the text reviewed and filled in the bracketed placeholders;
 * `LAST_UPDATED` moves whenever either page changes in substance.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/tala";

export const LAST_UPDATED = "27 December 2026";

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-5 py-5">
        <Link href="/" aria-label="Tagalingo home">
          <Logo />
        </Link>
      </header>
      <main className="mx-auto max-w-3xl px-5 pb-16">
        <p className="mb-6 rounded-2xl border-2 border-mango bg-mango-soft px-4 py-3 font-bold text-ink">
          Draft: not yet reviewed. This text describes what Tagalingo does today, but it has not been checked by a
          lawyer.
        </p>
        <h1 className="font-display text-4xl text-ink sm:text-5xl">{title}</h1>
        <p className="mt-2 text-ink-soft">Last updated {LAST_UPDATED}</p>
        <div className="mt-8 space-y-8 text-lg leading-relaxed">{children}</div>
        <nav aria-label="Legal pages" className="mt-12 flex gap-6 border-t-2 border-line pt-6 font-bold text-lagoon-fg">
          <Link href="/privacy" className="hover:underline">
            Privacy policy
          </Link>
          <Link href="/terms" className="hover:underline">
            Terms
          </Link>
          <Link href="/" className="hover:underline">
            Home
          </Link>
        </nav>
      </main>
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-2xl text-ink">{title}</h2>
      {children}
    </section>
  );
}
