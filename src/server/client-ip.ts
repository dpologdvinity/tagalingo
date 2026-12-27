import "server-only";
/**
 * The calling client's address for rate-limit keys, read from the current request. On Fly.io (detected
 * by `FLY_APP_NAME`) only the edge-set `Fly-Client-IP` header is trusted; see `clientIp`.
 */
import { headers } from "next/headers";
import { getEnv } from "@/lib/env";
import { clientIp } from "@/lib/rate-limit";

export async function requestClientIp(): Promise<string> {
  return clientIp(await headers(), { onFly: Boolean(getEnv().FLY_APP_NAME) });
}
