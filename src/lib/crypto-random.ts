/**
 * Unbiased random integers from the Web Crypto API (browser and Node). Used where the choice should not
 * be predictable (the speed-round board). The seedable `rng` in `random.ts` stays for deterministic uses.
 */

/** A uniform integer in [0, max). Rejection sampling avoids the modulo bias of `value % max`. */
export function randomInt(max: number): number {
  if (!Number.isInteger(max) || max < 1 || max > 2 ** 32)
    throw new RangeError(`max must be an integer in 1..2^32, got ${max}`);
  const range = 2 ** 32;
  const limit = range - (range % max); // values at or above this would favour the low results
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    if (buffer[0]! < limit) return buffer[0]! % max;
  }
}
