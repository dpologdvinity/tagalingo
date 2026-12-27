/**
 * The 404 screen, shared by the root and app-group `not-found.tsx`.
 *
 * Signed-in learners are sent back to their path; everyone else to the landing page. Only the JWT
 * is checked (no database), so a 404 still renders when the database is down. Signed-out visitors
 * only reach this through `notFound()` on a public page: the proxy redirects unknown URLs to /login.
 */
import { auth } from "@/auth";
import { Tala } from "@/components/tala";
import { ButtonLink } from "@/components/ui";

export async function NotFoundScreen({ fullPage = false }: { fullPage?: boolean }) {
  const session = await auth();
  const signedIn = Boolean(session?.user?.id);
  const Frame = fullPage ? "main" : "div"; // the app frame already has a <main>
  return (
    <Frame
      className={`mx-auto flex max-w-md flex-col items-center px-5 py-16 text-center ${fullPage ? "min-h-screen justify-center" : ""}`}
    >
      <Tala size={96} mood="sleepy" />
      <h1 className="mt-6 font-display text-4xl text-ink">Wala rito.</h1>
      <p className="mt-2 text-lg text-ink-soft">
        There’s nothing here. The page may have moved, or the link may be wrong.
      </p>
      <div className="mt-8 w-full max-w-xs">
        <ButtonLink href={signedIn ? "/learn" : "/"} className="w-full">
          {signedIn ? "Back to your path" : "Back home"}
        </ButtonLink>
      </div>
    </Frame>
  );
}
