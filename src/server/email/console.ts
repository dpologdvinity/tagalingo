/**
 * Console transport, the development default. Outside production (`logLinks`) it prints the whole message so a
 * developer can click the link. In production it logs only a redacted recipient and the subject: a reset link in a
 * log is a working key to the account, and logs travel further than inboxes.
 */
import { redactEmail, type EmailMessage } from "@/lib/email/messages";
import type { EmailTransport } from "./transport";

export function createConsoleTransport({
  logLinks,
  log = console,
}: {
  logLinks: boolean;
  log?: Pick<Console, "info">;
}): EmailTransport {
  return {
    async send(message: EmailMessage) {
      if (logLinks) {
        log.info(`[email] to ${message.to}: ${message.subject}\n${message.text}`);
        return;
      }
      log.info(`[email] to ${redactEmail(message.to)}: ${message.subject} (body withheld)`);
    },
  };
}
