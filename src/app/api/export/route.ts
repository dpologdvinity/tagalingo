/**
 * GET /api/export: the signed-in learner's data as a JSON download. The learner is read from the session and
 * nothing in the request can name another one, so this can only ever return the caller's own record. The proxy
 * skips /api, so the check lives here.
 */
import { RATE_LIMITS, dataExportKey, retryInMinutes } from "@/lib/rate-limit";
import { consume } from "@/server/rate-limit-db";
import { buildExport } from "@/server/export";
import { getCurrentUser } from "@/server/session";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Sign in to download your data." }, { status: 401 });
  const limit = await consume(dataExportKey(user.id), RATE_LIMITS.dataExport);
  if (!limit.allowed)
    return Response.json(
      { error: `Too many downloads. Try again in ${retryInMinutes(limit.retryAfterSeconds)}.` },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  const data = await buildExport(user.id);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="tagalingo-data-${day}.json"`,
      // A personal download: never stored by a shared cache or the back/forward cache.
      "Cache-Control": "private, no-store",
    },
  });
}
