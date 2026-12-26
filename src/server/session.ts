/**
 * Server-side session helpers. Pages and server actions call these instead of trusting the
 * JWT alone, so a deleted user (e.g. after `db:reset`) is treated as signed out.
 */
import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import type { User } from "@/generated/prisma/client";
import { canReview } from "@/lib/roles";
import { settleStreakFreezesOrKeep } from "./streak";

/**
 * The signed-in user, or null (no session, or session for a user that no longer exists).
 *
 * Streak-freeze settlement is lazy (no cron), so it runs here, on every request. `cache` makes the
 * layout and the page of one request share a single load and see the same settled user.
 */
export const getCurrentUser = cache(async (): Promise<User | null> => {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  const user = await db.user.findUnique({ where: { id } });
  return user ? settleStreakFreezesOrKeep(user) : null;
});

export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** Studio pages: non-reviewers get a 404 rather than a hint that the page exists. */
export async function requireReviewer(): Promise<User> {
  const user = await requireUser();
  if (!canReview(user)) notFound();
  return user;
}
