/**
 * Authorising the scheduler's `POST /api/cron/reminders`: the `Authorization` header must be exactly
 * `Bearer <CRON_SECRET>`. Both sides are hashed to SHA-256 first, so `timingSafeEqual` compares equal-length buffers
 * and the comparison time says nothing about the secret, its length included.
 */
import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value).digest();

export function isAuthorizedCron(header: string | null, secret: string): boolean {
  return timingSafeEqual(digest(header ?? ""), digest(`Bearer ${secret}`));
}
