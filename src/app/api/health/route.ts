/**
 * GET /api/health: liveness plus a database check for the host's health probe. Public, never
 * cached, and the body carries no internal detail (no error messages, hosts or versions of
 * dependencies). `src/proxy.ts` skips `/api`, so no login redirect applies.
 */
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import pkg from "../../../../package.json";

export const dynamic = "force-dynamic";

const DB_TIMEOUT_MS = 2000;
const NO_STORE = { "Cache-Control": "no-store" };

/** Build id from the deploy (APP_VERSION, else the Vercel commit), else the package version. Never throws. */
function buildVersion(): string {
  try {
    const env = getEnv();
    return env.APP_VERSION ?? env.VERCEL_GIT_COMMIT_SHA ?? pkg.version;
  } catch {
    return pkg.version;
  }
}

/** `SELECT 1`, abandoned after the timeout so a hung database still yields an answer. */
async function dbIsUp(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), DB_TIMEOUT_MS);
    });
    await Promise.race([db.$queryRaw`SELECT 1`, timeout]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  if (!(await dbIsUp())) {
    return Response.json({ status: "error", db: "down" }, { status: 503, headers: NO_STORE });
  }
  const version = buildVersion();
  return Response.json({ status: "ok", db: "ok", version }, { headers: NO_STORE });
}
