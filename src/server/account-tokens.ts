import "server-only";
/**
 * Storage for the one-time links in account emails (token rules in `lib/account-token.ts`).
 *
 * - Issuing a token deletes the learner's earlier tokens of that kind, so only the newest link works, and sweeps
 *   every expired token while it is there (no cron needed). The learner's row lock serialises two issues at once.
 * - Looking a token up checks the selector, then the verifier hash in constant time, the kind, the expiry and,
 *   for links sent to the account address, that the address hasn't changed since.
 * - Using a token deletes it inside the caller's transaction; only the transaction whose delete removed the row
 *   may act, so two simultaneous uses of one link can't both succeed.
 */
import { db } from "@/lib/db";
import { createToken, isExpired, parseToken, tokenExpiry, verifierMatches, type TokenKind } from "@/lib/account-token";
import type { AccountToken, Prisma, User } from "@/generated/prisma/client";
import { lockLearner } from "./lock";

/** Store a new token of `kind` for the learner, sent to `email`; returns the link token (never stored). */
export async function issueToken(
  userId: string,
  kind: TokenKind,
  email: string,
  now: Date = new Date(),
): Promise<string> {
  const { token, selector, verifierHash } = createToken();
  await db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    await tx.accountToken.deleteMany({ where: { OR: [{ userId, kind }, { expiresAt: { lte: now } }] } });
    await tx.accountToken.create({
      data: { id: selector, userId, kind, verifierHash, email, expiresAt: tokenExpiry(kind, now) },
    });
  });
  return token;
}

/** The live token behind `raw` if it is one of `kinds`, without using it (pages check a link before showing a form). */
export async function findValidToken(
  raw: string,
  kinds: readonly TokenKind[],
  now: Date = new Date(),
): Promise<(AccountToken & { user: User }) | null> {
  const parsed = parseToken(raw);
  if (!parsed) return null;
  const row = await db.accountToken.findUnique({ where: { id: parsed.selector }, include: { user: true } });
  if (!row || !verifierMatches(parsed.verifier, row.verifierHash)) return null;
  if (!kinds.includes(row.kind) || isExpired(row.expiresAt, now)) return null;
  // A reset or verification link was for the address the account had then; after an email change it is dead.
  if (row.kind !== "EMAIL_CHANGE" && row.email !== row.user.email) return null;
  return row;
}

/** Use the token `id` inside `tx`: true only for the one caller whose delete removed it. */
export async function claimToken(tx: Prisma.TransactionClient, id: string): Promise<boolean> {
  const { count } = await tx.accountToken.deleteMany({ where: { id } });
  return count === 1;
}
