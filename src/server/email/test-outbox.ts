/**
 * Test transport: an in-memory outbox that integration tests read directly. The e2e suite drives a separate
 * server process, so when `EMAIL_OUTBOX_FILE` is set each message is also appended to that file as one JSON line,
 * which the Playwright helpers read. `lib/email/config.ts` refuses this transport on a deployed app.
 */
import { appendFile } from "node:fs/promises";
import type { EmailMessage } from "@/lib/email/messages";
import type { EmailTransport } from "./transport";

export type SentEmail = EmailMessage & { sentAt: string };

const outbox: SentEmail[] = [];

/** Messages sent in this process, oldest first. */
export const testOutbox = (): readonly SentEmail[] => outbox;

export function clearTestOutbox(): void {
  outbox.length = 0;
}

export function createTestTransport({ outboxFile }: { outboxFile?: string }): EmailTransport {
  return {
    async send(message: EmailMessage) {
      const sent = { ...message, sentAt: new Date().toISOString() };
      outbox.push(sent);
      if (outboxFile) await appendFile(outboxFile, `${JSON.stringify(sent)}\n`, "utf8");
    },
  };
}
