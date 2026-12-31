/**
 * The interface every account-email transport implements (console, test outbox, Resend). A transport either
 * delivers the message or throws; callers in `server/email/index.ts` catch, log without the body and move on.
 */
import type { EmailMessage } from "@/lib/email/messages";

export interface EmailTransport {
  send(message: EmailMessage): Promise<void>;
}
