/**
 * Integration tests for the rate-limited credentials check: counting per email and per IP, reset on
 * success, identical copy for known and unknown emails, and the public demo account's exemption.
 */
import bcrypt from "bcryptjs";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { DEMO_ACCOUNT } from "@/lib/demo";
import { limitMessage, loginEmailKey, loginIpKey } from "@/lib/rate-limit";
import { RATE_LIMITED_PREFIX, authorizeCredentials, InvalidLogin, LoginRateLimited } from "./credentials";
import { consume } from "./rate-limit-db";

const PASSWORD = "correct-horse-battery";
let n = 0;
const uniq = () => `${Date.now()}-${n++}`;
const ip = () => `192.0.2.${(n++ % 250) + 1}-${uniq()}`;
let learnerEmail: string;

/** A learner nobody else in this file has used, so earlier failures can't lock it. */
async function newLearner(): Promise<string> {
  const email = `cred-${uniq()}@test.local`;
  await db.user.create({ data: { email, name: "Cred", passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  return email;
}

beforeAll(async () => {
  learnerEmail = await newLearner();
  await db.user.upsert({
    where: { email: DEMO_ACCOUNT.email },
    update: { passwordHash: await bcrypt.hash(DEMO_ACCOUNT.password, 4) },
    create: { email: DEMO_ACCOUNT.email, name: "Demo", passwordHash: await bcrypt.hash(DEMO_ACCOUNT.password, 4) },
  });
});

const attempt = (email: string, password: string, from: string) => authorizeCredentials({ email, password }, from);
const outcome = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => (e instanceof LoginRateLimited ? e.code : e instanceof InvalidLogin ? "invalid" : String(e)),
  );

describe("per-email limit", () => {
  it("allows ten wrong passwords, then limits even the right one, with the same code for any email", async () => {
    const [known, unknown] = [learnerEmail, `nobody-${uniq()}@test.local`];
    for (const email of [known, unknown]) {
      const from = ip();
      for (let i = 0; i < 10; i++) expect(await outcome(attempt(email, "wrong", from))).toBe("invalid");
      const limited = await outcome(attempt(email, PASSWORD, from));
      expect(limited).toMatch(new RegExp(`^${RATE_LIMITED_PREFIX}\\d+$`));
      expect(limitMessage(Number(limited.slice(RATE_LIMITED_PREFIX.length)))).toMatch(
        /^Too many attempts\. Try again in \d+ minutes?\.$/,
      );
    }
  });

  it("clears the email's failures when the login succeeds", async () => {
    const email = `reset-${uniq()}@test.local`;
    await db.user.create({ data: { email, name: "Reset", passwordHash: await bcrypt.hash(PASSWORD, 4) } });
    const from = ip();
    for (let i = 0; i < 9; i++) await outcome(attempt(email, "wrong", from));
    expect(await outcome(attempt(email, PASSWORD, from))).toBe("ok");
    expect(await db.rateLimitBucket.findUnique({ where: { key: loginEmailKey(email) } })).toBeNull();
    for (let i = 0; i < 10; i++) expect(await outcome(attempt(email, "wrong", from))).toBe("invalid");
  });
});

describe("per-IP limit", () => {
  it("counts successful and failed attempts alike, across emails", async () => {
    const from = ip();
    const learnerEmail = await newLearner();
    for (let i = 0; i < 15; i++) expect(await outcome(attempt(learnerEmail, PASSWORD, from))).toBe("ok");
    for (let i = 0; i < 15; i++)
      expect(await outcome(attempt(`x${i}-${uniq()}@test.local`, "w", from))).toBe("invalid");
    const limited = await outcome(attempt(learnerEmail, PASSWORD, from));
    expect(limited).toMatch(/^rate_limited:\d+$/);
    expect((await db.rateLimitBucket.findUnique({ where: { key: loginIpKey(from) } }))?.count).toBe(31);
  });

  it("does not limit a different address", async () => {
    const busy = ip();
    for (let i = 0; i < 31; i++) await consume(loginIpKey(busy), { limit: 30, windowSeconds: 900 });
    expect(await outcome(attempt(await newLearner(), PASSWORD, ip()))).toBe("ok");
  });
});

describe("demo account", () => {
  it("cannot be locked out by wrong passwords", async () => {
    const attacker = ip();
    for (let i = 0; i < 12; i++) expect(await outcome(attempt(DEMO_ACCOUNT.email, "wrong", attacker))).toBe("invalid");
    expect(await outcome(attempt(DEMO_ACCOUNT.email, DEMO_ACCOUNT.password, ip()))).toBe("ok");
    expect(await db.rateLimitBucket.findUnique({ where: { key: loginEmailKey(DEMO_ACCOUNT.email) } })).toBeNull();
  });

  it("is still limited per IP", async () => {
    const from = ip();
    for (let i = 0; i < 30; i++) await outcome(attempt(DEMO_ACCOUNT.email, DEMO_ACCOUNT.password, from));
    expect(await outcome(attempt(DEMO_ACCOUNT.email, DEMO_ACCOUNT.password, from))).toMatch(/^rate_limited:/);
  });
});
