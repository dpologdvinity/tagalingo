/**
 * Resend transport: one `POST https://api.resend.com/emails` per message (https://resend.com/docs/api-reference/emails/send-email).
 * Plain `fetch` rather than the SDK keeps a dependency out of the server bundle. A failure throws with the HTTP
 * status only: the response body can quote the request, and the request carries a working link.
 */
import type { EmailMessage } from "@/lib/email/messages";
import type { EmailTransport } from "./transport";

const ENDPOINT = "https://api.resend.com/emails";
/** A send that hasn't answered by then is abandoned; the learner can ask again. */
const TIMEOUT_MS = 10_000;

export function createResendTransport({
  apiKey,
  from,
  fetch = globalThis.fetch,
}: {
  apiKey: string;
  from: string;
  fetch?: typeof globalThis.fetch;
}): EmailTransport {
  return {
    async send(message: EmailMessage) {
      const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`Resend answered ${response.status}`);
    },
  };
}
