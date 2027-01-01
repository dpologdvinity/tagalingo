/**
 * Integration tests for account emails against a real Postgres: the password-reset, verification and email-change
 * token lifecycles (stored hashed, single use, expiry, newer replaces older, bound to the address they were sent
 * to), session invalidation after a reset, and that unknown or demo addresses get nothing. Mail goes to the
 * in-memory test outbox (`EMAIL_PROVIDER=test` in `vitest.integration.config.ts`).
 */
import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string }; sv?: number } }));
vi.mock("@/auth", () => ({ auth: async () => session.current }));

import { db } from "@/lib/db";
import { DEMO_ACCOUNT } from "@/lib/demo";
import { TOKEN_TTL_MS, parseToken } from "@/lib/account-token";
import {
  confirmEmail,
  requestEmailChange,
  requestPasswordReset,
  resetPassword,
  sendVerificationEmail,
} from "./account-email";
import { deleteAccount } from "./account";
import { findValidToken } from "./account-tokens";
import { clearTestOutbox, testOutbox } from "./email/test-outbox";
import { getCurrentUser } from "./session";

const PASSWORD = "correct-horse-battery";
let n = 0;
const uniq = () => `${Date.now()}-${n++}`;

async function newLearner(overrides: { emailVerified?: Date } = {}) {
  return db.user.create({
    data: {
      email: `mail-${uniq()}@test.local`,
      name: "Maria",
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      ...overrides,
    },
  });
}

/** The token in the newest outbox message to `to`, read from its link the way a learner would follow it. */
function linkToken(to: string): string {
  const message = testOutbox().findLast((m) => m.to === to);
  if (!message) throw new Error(`no email to ${to}`);
  const match = /\/(?:reset-password|verify-email)\?token=([A-Za-z0-9_.-]+)/.exec(message.text);
  if (!match) throw new Error("no link in the email");
  return match[1]!;
}

const sentTo = (to: string) => testOutbox().filter((m) => m.to === to);

beforeEach(() => clearTestOutbox());

describe("password reset", () => {
  it("emails a one-hour link whose secret is stored only as a hash, and that sets the new password once", async () => {
    const user = await newLearner();
    await requestPasswordReset(user.email);

    expect(sentTo(user.email)).toHaveLength(1);
    const token = linkToken(user.email);
    expect(sentTo(user.email)[0]!.text).toContain(`http://localhost:3000/reset-password?token=${token}`);
    const row = await db.accountToken.findUniqueOrThrow({ where: { id: parseToken(token)!.selector } });
    expect(row.kind).toBe("PASSWORD_RESET");
    expect(token).not.toContain(row.verifierHash);
    expect(row.verifierHash).not.toContain(parseToken(token)!.verifier);
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeCloseTo(TOKEN_TTL_MS.PASSWORD_RESET, -3);

    expect(await resetPassword(token, "a-brand-new-password")).toBe("ok");
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(await bcrypt.compare("a-brand-new-password", after.passwordHash)).toBe(true);
    // Following the emailed link proves the learner reads that inbox.
    expect(after.emailVerified).not.toBeNull();

    expect(await resetPassword(token, "another-password-1")).toBe("invalid");
    expect(
      await bcrypt.compare(
        "a-brand-new-password",
        (await db.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash,
      ),
    ).toBe(true);
  });

  it("lets only one of two simultaneous uses of a link through", async () => {
    const user = await newLearner();
    await requestPasswordReset(user.email);
    const token = linkToken(user.email);
    const results = await Promise.all([
      resetPassword(token, "first-password-1"),
      resetPassword(token, "second-password-2"),
    ]);
    expect(results.sort()).toEqual(["invalid", "ok"]);
  });

  it("stops working after an hour", async () => {
    const user = await newLearner();
    const issued = new Date(Date.now() - TOKEN_TTL_MS.PASSWORD_RESET - 1000);
    await requestPasswordReset(user.email, issued);
    expect(await resetPassword(linkToken(user.email), "a-brand-new-password")).toBe("invalid");
  });

  it("replaces an older link with the newer one", async () => {
    const user = await newLearner();
    await requestPasswordReset(user.email);
    const older = linkToken(user.email);
    await requestPasswordReset(user.email);
    const newer = linkToken(user.email);
    expect(newer).not.toBe(older);
    expect(await db.accountToken.count({ where: { userId: user.id, kind: "PASSWORD_RESET" } })).toBe(1);
    expect(await resetPassword(older, "a-brand-new-password")).toBe("invalid");
    expect(await resetPassword(newer, "a-brand-new-password")).toBe("ok");
  });

  it("rejects a tampered or malformed link", async () => {
    const user = await newLearner();
    await requestPasswordReset(user.email);
    const token = linkToken(user.email);
    const flipped = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
    for (const bad of [flipped, "nonsense", "", `${token}x`])
      expect(await resetPassword(bad, "a-brand-new-password")).toBe("invalid");
    expect(await resetPassword(token, "a-brand-new-password")).toBe("ok");
  });

  it("sends nothing and stores nothing for an unknown address or the shared demo account", async () => {
    const before = await db.accountToken.count();
    await requestPasswordReset(`nobody-${uniq()}@test.local`);
    await db.user.upsert({
      where: { email: DEMO_ACCOUNT.email },
      update: {},
      create: { email: DEMO_ACCOUNT.email, name: "Demo", passwordHash: await bcrypt.hash(DEMO_ACCOUNT.password, 4) },
    });
    await requestPasswordReset(DEMO_ACCOUNT.email);
    expect(testOutbox()).toEqual([]);
    expect(await db.accountToken.count()).toBe(before);
  });

  it("cancels a pending email change, so whoever asked for it can't take the account after the reset", async () => {
    const user = await newLearner();
    const next = `takeover-${uniq()}@test.local`;
    await requestEmailChange(user, next);
    const change = linkToken(next);
    await requestPasswordReset(user.email);
    expect(await resetPassword(linkToken(user.email), "a-brand-new-password")).toBe("ok");
    expect(await confirmEmail(change)).toBe("invalid");
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(user.email);
  });

  it("signs out every existing session", async () => {
    const user = await newLearner();
    session.current = { user: { id: user.id }, sv: user.sessionVersion };
    expect((await getCurrentUser())?.id).toBe(user.id);
    // A session from before this change carries no version, which counts as the default.
    session.current = { user: { id: user.id } };
    expect((await getCurrentUser())?.id).toBe(user.id);

    await requestPasswordReset(user.email);
    expect(await resetPassword(linkToken(user.email), "a-brand-new-password")).toBe("ok");
    expect(await getCurrentUser()).toBeNull();
    session.current = { user: { id: user.id }, sv: user.sessionVersion };
    expect(await getCurrentUser()).toBeNull();
    // A sign-in after the reset carries the new version.
    session.current = { user: { id: user.id }, sv: user.sessionVersion + 1 };
    expect((await getCurrentUser())?.id).toBe(user.id);
    session.current = null;
  });
});

describe("email verification", () => {
  it("emails a 24-hour link that verifies the address once", async () => {
    const user = await newLearner();
    expect(await sendVerificationEmail(user.id)).toBe("sent");
    const token = linkToken(user.email);
    expect(sentTo(user.email)[0]!.text).toContain(`/verify-email?token=${token}`);
    expect((await findValidToken(token, ["EMAIL_VERIFY"]))?.kind).toBe("EMAIL_VERIFY");

    expect(await confirmEmail(token)).toBe("verified");
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified).not.toBeNull();
    expect(await confirmEmail(token)).toBe("invalid");
  });

  it("expires after a day, and a reset link can't be used to verify", async () => {
    const user = await newLearner();
    await sendVerificationEmail(user.id, new Date(Date.now() - TOKEN_TTL_MS.EMAIL_VERIFY - 1000));
    expect(await confirmEmail(linkToken(user.email))).toBe("invalid");
    await requestPasswordReset(user.email);
    expect(await confirmEmail(linkToken(user.email))).toBe("invalid");
  });

  it("sends nothing to an address that is already verified", async () => {
    const user = await newLearner({ emailVerified: new Date() });
    expect(await sendVerificationEmail(user.id)).toBe("verified");
    expect(testOutbox()).toEqual([]);
  });
});

describe("email change", () => {
  it("emails the new address, changes it only when that link is opened, and tells the old address", async () => {
    const user = await newLearner({ emailVerified: new Date() });
    const next = `new-${uniq()}@test.local`;
    await requestEmailChange(user, next);
    // The old address hears about the request at once, with no link that acts on the account.
    expect(sentTo(user.email).map((m) => m.subject)).toEqual(["Someone asked to change your Tagalingo email"]);
    expect(sentTo(user.email)[0]!.text).not.toMatch(/token=/);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(user.email);

    expect(await confirmEmail(linkToken(next))).toBe("changed");
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.email).toBe(next);
    expect(after.emailVerified!.getTime()).toBeGreaterThan(user.emailVerified!.getTime());
    expect(sentTo(user.email)).toHaveLength(2);
    expect(sentTo(user.email)[1]!.subject).toMatch(/email was changed/);
  });

  it("sends nothing to an address another account already uses, but still tells the learner's own address", async () => {
    const [user, other] = [await newLearner(), await newLearner()];
    await requestEmailChange(user, other.email);
    expect(testOutbox().map((m) => m.to)).toEqual([user.email]);
  });

  it("refuses the change if the address was taken after the link went out", async () => {
    const user = await newLearner();
    const next = `race-${uniq()}@test.local`;
    await requestEmailChange(user, next);
    const token = linkToken(next);
    await db.user.create({ data: { email: next, name: "Quick", passwordHash: "x" } });
    expect(await confirmEmail(token)).toBe("taken");
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(user.email);
  });

  it("kills links sent to the old address", async () => {
    const user = await newLearner();
    await sendVerificationEmail(user.id);
    const verifyOld = linkToken(user.email);
    await requestPasswordReset(user.email);
    const resetOld = linkToken(user.email);
    const next = `move-${uniq()}@test.local`;
    await requestEmailChange(user, next);
    expect(await confirmEmail(linkToken(next))).toBe("changed");
    expect(await confirmEmail(verifyOld)).toBe("invalid");
    expect(await resetPassword(resetOld, "a-brand-new-password")).toBe("invalid");
  });
});

describe("account deletion", () => {
  it("deletes the learner's links with the account", async () => {
    const user = await newLearner();
    await requestPasswordReset(user.email);
    await sendVerificationEmail(user.id);
    expect(await db.accountToken.count({ where: { userId: user.id } })).toBe(2);
    await deleteAccount(user);
    expect(await db.accountToken.count({ where: { userId: user.id } })).toBe(0);
  });
});
