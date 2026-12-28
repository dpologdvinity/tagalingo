/**
 * POST /api/cron/reminders: the scheduler's trigger for the daily-reminder sender (a GitHub Actions cron every 15
 * minutes, `.github/workflows/reminders-cron.yml`). Living in the app means every deploy updates it, and the request
 * wakes the stopped Fly machine. It runs the same `sendDueReminders` as `npm run reminders:send`, which is safe at
 * any interval and under overlapping runs.
 *
 * Without `CRON_SECRET` the route doesn't exist (404). Otherwise it needs `Authorization: Bearer <CRON_SECRET>`,
 * compared in constant time before any database work; authorised runs are rate limited app-wide. The proxy skips
 * /api, so this check is the only gate.
 */
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { RATE_LIMITS, cronRemindersKey } from "@/lib/rate-limit";
import { isAuthorizedCron } from "@/lib/reminders/cron-auth";
import { sendDueReminders } from "@/lib/reminders/run";
import { webPushSender } from "@/lib/reminders/web-push-sender";
import { consume } from "@/server/rate-limit-db";

export const dynamic = "force-dynamic";

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

export async function POST(request: Request): Promise<Response> {
  const { CRON_SECRET, VAPID } = getEnv();
  if (!CRON_SECRET) return new Response(null, { status: 404 });
  if (!isAuthorizedCron(request.headers.get("authorization"), CRON_SECRET))
    return reply({ error: "Unauthorized" }, 401);
  if (!VAPID) return reply({ error: "Reminders are off: the VAPID keys are not set." }, 503);
  const limit = await consume(cronRemindersKey, RATE_LIMITS.cronReminders);
  if (!limit.allowed)
    return reply({ error: "Too many runs." }, 429, { "Retry-After": String(limit.retryAfterSeconds) });
  try {
    return reply(await sendDueReminders(db, webPushSender(VAPID)));
  } catch (error) {
    console.error("reminder run failed", error);
    return reply({ error: "The reminder run failed." }, 500);
  }
}
