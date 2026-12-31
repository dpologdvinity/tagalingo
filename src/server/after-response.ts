import "server-only";
/**
 * Run work after the response has been sent (Next's `after`), with its failure logged rather than lost.
 *
 * Forgot-password uses it so the reply comes back in the same time whether or not the address has an account:
 * the lookup, the token and the email all happen once the learner already has the page. `after` is best effort
 * (it dies with the process), which suits an email the learner can simply ask for again.
 */
import { after } from "next/server";

export function afterResponse(label: string, task: () => Promise<unknown>): void {
  after(async () => {
    try {
      await task();
    } catch (e) {
      console.error(`[after] ${label} failed: ${e instanceof Error ? e.message : "unknown error"}`);
    }
  });
}
