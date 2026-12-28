/**
 * Scheduled housekeeping: send the daily reminders that are due, and prune old cached explanations.
 * Safe to run at any interval and concurrently with itself (see src/lib/reminders/run.ts); on Fly it runs
 * hourly on a scheduled machine (README, "Daily reminders").
 *
 *   npm run reminders:send
 *   npm run reminders:send -- --outbox pushes.jsonl   # write each push to a file instead of sending it (tests)
 *
 * Without VAPID keys reminders are off and only the prune runs. Logs counts only, never endpoints or learners.
 */
import "dotenv/config";
import { appendFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { pruneOldExplanations } from "../src/lib/explain/prune";
import { LOCAL_DATABASE_URL } from "../src/lib/env-defaults";
import { vapidFromEnv } from "../src/lib/reminders/config";
import { sendDueReminders, type PushSender } from "../src/lib/reminders/run";
import { webPushSender } from "../src/lib/reminders/web-push-sender";

/** A stand-in push service for the end-to-end test: one JSON line per push, nothing leaves the machine. */
const outboxSender =
  (file: string): PushSender =>
  async (target, payload) => {
    appendFileSync(file, `${JSON.stringify({ endpoint: target.endpoint, payload })}\n`);
    return { ok: true };
  };

async function main() {
  const { values } = parseArgs({ options: { outbox: { type: "string" } } });
  // An outbox run claims today's reminders without sending them, so it must never run against production.
  if (values.outbox && process.env.FLY_APP_NAME) throw new Error("--outbox is for tests; refusing to run on Fly.");
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL || LOCAL_DATABASE_URL }),
  });
  try {
    console.log(`explanations: pruned ${await pruneOldExplanations(prisma)}`);
    const { config, warnings } = vapidFromEnv(process.env);
    for (const w of warnings) console.warn(`[env] ${w}`);
    if (!config) {
      console.log("reminders: off (VAPID keys not set)");
      return;
    }
    const send = values.outbox ? outboxSender(values.outbox) : webPushSender(config);
    const s = await sendDueReminders(prisma, send);
    console.log(
      `reminders: ${s.reminded} learners, ${s.pushes} pushes, ${s.delivered} delivered, ${s.failed} failed, ${s.removed} subscriptions removed`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
