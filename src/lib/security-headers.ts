/**
 * Response headers sent on every route (wired up in `next.config.ts`).
 *
 * There is deliberately no script-src CSP: Next.js inlines scripts for hydration, so a useful
 * policy needs per-request nonces, which is a project of its own (see ARCHITECTURE.md).
 * `frame-ancestors` is the one CSP directive that needs no nonce, and it replaces X-Frame-Options
 * in modern browsers (both are sent so older ones are covered too).
 */

export type HeaderEntry = { key: string; value: string };

/**
 * Permissions-Policy: the microphone is allowed for our own origin because speech-recognition
 * exercises listen to the learner; everything else the app never uses is switched off.
 */
export const PERMISSIONS_POLICY = "microphone=(self), camera=(), geolocation=()";

export function securityHeaders(production: boolean): HeaderEntry[] {
  const headers: HeaderEntry[] = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
    { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
  ];
  // HSTS on plain-http localhost would be ignored by browsers, but keep dev responses clean.
  if (production) headers.push({ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" });
  return headers;
}

/** Pages whose URL carries an emailed one-time token (`?token=…`). */
export const TOKEN_PAGES = ["/reset-password", "/verify-email"] as const;

/**
 * Extra headers for `TOKEN_PAGES`, listed after `securityHeaders` in `next.config.ts` so this Referrer-Policy wins:
 * no request from the page (a link, a font) may carry the token in its Referer, and nothing may cache the page.
 */
export function tokenPageHeaders(): HeaderEntry[] {
  return [
    { key: "Referrer-Policy", value: "no-referrer" },
    { key: "Cache-Control", value: "no-store" },
  ];
}
