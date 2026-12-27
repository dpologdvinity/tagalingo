/**
 * Fallback screen shared by the error boundaries (`error.tsx` at the root and in the app group).
 *
 * It never prints `error.message` or a stack: Server Component errors arrive with a generic message
 * anyway, but client errors carry the original text, which may hold internals. The `digest` (a hash
 * Next.js also writes to the server log) is the only detail shown, so a learner can report it.
 */
import { Tala } from "@/components/tala";
import { Button, ButtonLink } from "@/components/ui";

export function ErrorScreen({
  digest,
  onRetry,
  fullPage = false,
}: {
  digest?: string;
  onRetry: () => void;
  /** True outside the app frame (no navigation around it), so the screen fills the viewport. */
  fullPage?: boolean;
}) {
  const Frame = fullPage ? "main" : "div"; // the app frame already has a <main>
  return (
    <Frame
      className={`mx-auto flex max-w-md flex-col items-center px-5 py-16 text-center ${fullPage ? "min-h-screen justify-center" : ""}`}
    >
      <Tala size={96} mood="sad" />
      <h1 className="mt-6 font-display text-4xl text-ink">May nangyaring mali.</h1>
      <p className="mt-2 text-lg text-ink-soft">
        Something went wrong on our side. Your progress is safe. Try again, or head back home.
      </p>
      <div className="mt-8 flex w-full max-w-xs flex-col gap-3">
        <Button onClick={onRetry}>Try again</Button>
        <ButtonLink href="/" variant="secondary">
          Back home
        </ButtonLink>
      </div>
      {digest && <p className="mt-6 text-sm text-ink-soft">Reference: {digest}</p>}
    </Frame>
  );
}
