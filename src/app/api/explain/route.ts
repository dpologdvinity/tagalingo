/**
 * POST /api/explain { attemptId, exerciseId, requestId } → { explanation } for one answer the signed-in
 * learner has already had graded (see `server/explain.ts`, which enforces that). A route handler, not a
 * server action: Next.js runs server actions one at a time, so a slow explanation would hold up the
 * learner's next Check behind it. The proxy skips /api, so the session check lives here.
 */
import { z } from "zod";
import { ExplainError, explainAnswer } from "@/server/explain";
import { getCurrentUser } from "@/server/session";

export const dynamic = "force-dynamic";

const id = z.string().min(1).max(64);
const bodySchema = z.object({ attemptId: id, exerciseId: id, requestId: id });

/** Three short ids fit in far less; anything bigger is refused before it is read. */
const MAX_BODY_BYTES = 1024;

/**
 * The body as text, or null once it passes `max` bytes. Streams it, so a chunked request without a
 * Content-Length can't make the server buffer more than the cap.
 */
async function readCapped(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** JSON with no-store: an explanation is personal and quotes the accepted answer. */
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request): Promise<Response> {
  const user = await getCurrentUser();
  if (!user) return reply({ error: "Sign in to see explanations." }, 401);
  // Only JSON: a cross-site form can't send it without a CORS preflight, which this route never grants.
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return reply({ error: "Send the request as JSON." }, 415);
  const text =
    Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES
      ? null
      : await readCapped(request, MAX_BODY_BYTES);
  if (text === null) return reply({ error: "That request is too large." }, 413);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: the schema check below refuses it.
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) return reply({ error: "That request isn't valid." }, 400);
  try {
    return reply({ explanation: await explainAnswer(user.id, parsed.data) });
  } catch (e) {
    if (e instanceof ExplainError) return reply({ error: e.message }, e.code === "rate_limited" ? 429 : 404);
    console.error(e);
    return reply({ error: "Couldn't explain that just now. Try again in a moment." }, 500);
  }
}
