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

/** JSON with no-store: an explanation is personal and quotes the accepted answer. */
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request): Promise<Response> {
  const user = await getCurrentUser();
  if (!user) return reply({ error: "Sign in to see explanations." }, 401);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES)
    return reply({ error: "That request is too large." }, 413);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "That request isn't valid." }, 400);
  try {
    return reply({ explanation: await explainAnswer(user.id, parsed.data) });
  } catch (e) {
    if (e instanceof ExplainError) return reply({ error: e.message }, e.code === "rate_limited" ? 429 : 404);
    console.error(e);
    return reply({ error: "Couldn't explain that just now. Try again in a moment." }, 500);
  }
}
