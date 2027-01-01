/**
 * Which transport sends account emails (password reset, verification, email change), read from the environment
 * (pure; it takes the environment as an argument so `lib/env.ts` and its tests share it).
 *
 * - `EMAIL_PROVIDER=resend` with `RESEND_API_KEY` and `EMAIL_FROM` sends real mail through Resend.
 * - `console` (the development default) logs each message; only outside production does it print the link.
 * - `test` keeps an in-memory outbox, mirrored to `EMAIL_OUTBOX_FILE` for the e2e suite. It is refused on a
 *   deployed app (`FLY_APP_NAME` set), and in any production build without `E2E=true`, since the file would hold
 *   working reset links.
 * - Production with nothing set is `none`: forms still answer as usual, and nothing is sent.
 *
 * Links point at `APP_URL`, else `https://<FLY_APP_NAME>.fly.dev`, else (outside production, or for the test
 * outbox) localhost. They are never built from the request's Host header, which a client can forge to send a
 * victim a link to their own site.
 * Warnings name the variable and the rule, never a value.
 */

export type EmailProvider = "resend" | "console" | "test" | "none";

export type EmailConfig = {
  provider: EmailProvider;
  /** Whether a learner can actually receive mail: forms that promise an email, and the verify banner, need it. */
  deliverable: boolean;
  /** Console transport outside production only: print the whole message, link included. */
  logLinks: boolean;
  from: string;
  /** Origin that links in emails start with; null only when email is off. */
  appUrl: string | null;
  resendApiKey?: string;
  outboxFile?: string;
};

const PROVIDERS = ["resend", "console", "test"] as const;
const DEFAULT_FROM = "Tagalingo <no-reply@tagalingo.local>";
/** `name@domain`, optionally as `Display Name <name@domain>`. */
const FROM_PATTERN = /^(?:[^<>@]*<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/;

function origin(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

export function emailFromEnv(
  source: Record<string, string | undefined>,
  isProd: boolean,
): { config: EmailConfig; warnings: string[] } {
  const value = (name: string) => source[name]?.trim() || undefined;
  const warnings: string[] = [];
  const off = (): EmailConfig => ({
    provider: "none",
    deliverable: false,
    logLinks: false,
    from: DEFAULT_FROM,
    appUrl: null,
  });
  const offWith = (warning: string) => ({ config: off(), warnings: [...warnings, warning] });

  const raw = value("EMAIL_PROVIDER")?.toLowerCase();
  let provider: EmailProvider = isProd ? "none" : "console";
  if (raw !== undefined) {
    if ((PROVIDERS as readonly string[]).includes(raw)) provider = raw as EmailProvider;
    else warnings.push(`EMAIL_PROVIDER: expected "resend", "console" or "test"; ignoring it`);
  }
  if (provider === "none") return { config: off(), warnings };

  const flyApp = value("FLY_APP_NAME");
  if (provider === "test" && flyApp) {
    return offWith('EMAIL_PROVIDER: "test" is ignored on a deployed app; account emails are off');
  }
  // A production build runs the e2e suite, which says so with E2E=true; anywhere else the outbox file would hold
  // working reset links, so a copied EMAIL_PROVIDER=test can't switch it on.
  if (provider === "test" && isProd && value("E2E") !== "true") {
    return offWith('EMAIL_PROVIDER: "test" needs E2E=true in a production build; account emails are off');
  }

  const explicitUrl = value("APP_URL");
  let appUrl = explicitUrl === undefined ? null : origin(explicitUrl);
  if (explicitUrl !== undefined && !appUrl) warnings.push("APP_URL: expected an http(s) URL; ignoring it");
  // The test outbox only runs off Fly (checked above), so localhost is right for it even in a production build.
  const local = !isProd || provider === "test";
  appUrl ??= flyApp ? `https://${flyApp}.fly.dev` : local ? `http://localhost:${value("PORT") ?? "3000"}` : null;

  const from = value("EMAIL_FROM");
  if (provider === "resend") {
    const resendApiKey = value("RESEND_API_KEY");
    if (!resendApiKey) return offWith("RESEND_API_KEY: missing; account emails are off");
    if (!from || !FROM_PATTERN.test(from)) {
      return offWith('EMAIL_FROM: expected an address like "Tagalingo <hello@example.com>"; account emails are off');
    }
    if (!appUrl) return offWith("APP_URL: required for account emails in production; account emails are off");
    return { config: { provider, deliverable: true, logLinks: false, from, appUrl, resendApiKey }, warnings };
  }

  const deliverable = provider === "test" || !isProd;
  if (deliverable && !appUrl)
    return offWith("APP_URL: required for account emails in production; account emails are off");
  const config: EmailConfig = {
    provider,
    deliverable,
    logLinks: provider === "console" && !isProd,
    from: from && FROM_PATTERN.test(from) ? from : DEFAULT_FROM,
    appUrl,
  };
  if (provider === "test") config.outboxFile = value("EMAIL_OUTBOX_FILE");
  return { config, warnings };
}
