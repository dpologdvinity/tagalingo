/**
 * Offline fallback. The service worker (`public/sw.js`) shows this page when a navigation fails because the
 * device has no connection. It is public and has no learner data, so it can be cached and shown to anyone.
 */
import type { Metadata } from "next";
import { Tala } from "@/components/tala";
import { ButtonLink } from "@/components/ui";

export const metadata: Metadata = { title: "You’re offline" };

export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-5 py-16 text-center">
      <Tala size={96} mood="sleepy" />
      <h1 className="mt-6 font-display text-4xl text-ink">Walang internet.</h1>
      <p className="mt-2 text-lg text-ink-soft">
        You’re offline. Lessons need a connection so your progress is saved, so reconnect and try again.
      </p>
      <div className="mt-8 w-full max-w-xs">
        <ButtonLink href="/learn" className="w-full">
          Try again
        </ButtonLink>
      </div>
    </main>
  );
}
