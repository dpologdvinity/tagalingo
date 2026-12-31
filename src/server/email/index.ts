import "server-only";
/**
 * The account-email entry point for server code: picks the transport `EMAIL_PROVIDER` configured (see
 * `lib/email/config.ts`), builds link URLs from the configured base URL, and sends without ever throwing.
 *
 * A failed or impossible send is logged with the purpose and the reason only. Message bodies hold working links,
 * so they are never logged here; the console transport decides for itself what it may print.
 */
import type { EmailConfig } from "@/lib/email/config";
import type { EmailMessage } from "@/lib/email/messages";
import { getEnv } from "@/lib/env";
import { createConsoleTransport } from "./console";
import { createResendTransport } from "./resend";
import { createTestTransport } from "./test-outbox";
import type { EmailTransport } from "./transport";

let cached: { config: EmailConfig; transport: EmailTransport | null } | null = null;

function transportFor(config: EmailConfig): EmailTransport | null {
  switch (config.provider) {
    case "resend":
      return createResendTransport({ apiKey: config.resendApiKey!, from: config.from });
    case "console":
      return createConsoleTransport({ logLinks: config.logLinks });
    case "test":
      return createTestTransport({ outboxFile: config.outboxFile });
    case "none":
      return null;
  }
}

function current() {
  const config = getEnv().EMAIL;
  if (cached?.config !== config) cached = { config, transport: transportFor(config) };
  return cached;
}

/** Whether a transport is configured at all (production's console transport counts, though it delivers nothing). */
export const emailEnabled = (): boolean => current().transport !== null;

/** Whether learners can receive account emails here; screens that promise one (and the verify banner) check it. */
export const emailDeliverable = (): boolean => current().config.deliverable;

/** Absolute link for an emailed token, on the configured origin (never the request's Host header). */
export function emailLink(path: "/reset-password" | "/verify-email", token: string): string {
  // appUrl is null only for production's console transport, which never prints a body, so a relative link is moot.
  const { appUrl } = current().config;
  return `${appUrl ?? ""}${path}?token=${encodeURIComponent(token)}`;
}

/** Send `message`; true when the transport accepted it. `purpose` ("password reset", ...) is all that gets logged. */
export async function sendEmail(message: EmailMessage, purpose: string): Promise<boolean> {
  const { transport } = current();
  if (!transport) {
    console.warn(`[email] no email provider is configured, so the ${purpose} email was not sent`);
    return false;
  }
  try {
    await transport.send(message);
    return true;
  } catch (e) {
    console.error(`[email] the ${purpose} email failed: ${e instanceof Error ? e.message : "unknown error"}`);
    return false;
  }
}
