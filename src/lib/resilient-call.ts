/**
 * Calls a server action so that a dropped connection or a server error is a recoverable state, not a
 * hang: each call is bounded by a timeout, and a transient failure is retried once after a short
 * backoff. Retrying is only safe because the server actions it wraps are idempotent (answers carry a
 * request id; completion replays its stored result).
 */

/** Returned when every attempt failed transiently; the caller shows "Connection lost" with a Retry. */
export const CONNECTION_LOST = Symbol("connection-lost");

export type ResilientOptions = { timeoutMs?: number; retries?: number; backoffMs?: number };

type ActionLike = { ok: true } | { ok: false; code: string };

/** A result that means "try again": the action's own catch-all for unexpected server failures. */
const isTransientResult = (r: ActionLike) => !r.ok && r.code === "server_error";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Rejects with `Error("timeout")` if `p` has not settled within `ms`. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export async function callResilient<T extends ActionLike>(
  call: () => Promise<T>,
  { timeoutMs = 15_000, retries = 1, backoffMs = 800 }: ResilientOptions = {},
): Promise<T | typeof CONNECTION_LOST> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(backoffMs);
    try {
      const result = await withTimeout(call(), timeoutMs);
      if (!isTransientResult(result)) return result;
    } catch {
      // A network error, abort or timeout: fall through to the next attempt.
    }
  }
  return CONNECTION_LOST;
}
