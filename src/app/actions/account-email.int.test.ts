/**
 * Integration tests for the account-email server actions: forgot password answers the same for any address and is
 * limited per address and per IP; resend is limited per learner and per IP; email change needs the current password
 * and counts wrong ones. Request context (headers, session, `after`) is mocked; the database and outbox are real.
 */
import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ip: "198.51.100.1",
  user: null as null | Record<string, unknown>,
  later: [] as Array<() => Promise<unknown>>,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": state.ip }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/server/session", () => ({ getCurrentUser: async () => state.user }));
vi.mock("@/server/after-response", () => ({
  afterResponse: (_: string, task: () => Promise<unknown>) => void state.later.push(task),
}));

import { db } from "@/lib/db";
import { clearTestOutbox, testOutbox } from "@/server/email/test-outbox";
import {
  changeEmailAction,
  forgotPasswordAction,
  resendVerificationAction,
  resetPasswordAction,
} from "./account-email";

const PASSWORD = "correct-horse-battery";
let n = 0;
const uniq = () => `${Date.now()}-${n++}`;
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
/** Run what the action left for after the response, as Next would. */
async function flush() {
  const tasks = state.later.splice(0);
  for (const task of tasks) await task();
}
async function newLearner() {
  return db.user.create({
    data: { email: `act-${uniq()}@test.local`, name: "Act", passwordHash: await bcrypt.hash(PASSWORD, 4) },
  });
}

beforeEach(() => {
  state.ip = `203.0.113.${uniq()}`;
  state.later.length = 0;
  clearTestOutbox();
});

describe("forgotPasswordAction", () => {
  it("answers the same for a known and an unknown address, and does the work after the response", async () => {
    const user = await newLearner();
    const known = await forgotPasswordAction(undefined, form({ email: ` ${user.email.toUpperCase()} ` }));
    const unknown = await forgotPasswordAction(undefined, form({ email: `nobody-${uniq()}@test.local` }));
    expect(known).toEqual({ sent: true });
    expect(unknown).toEqual(known);
    expect(testOutbox()).toEqual([]);
    await flush();
    expect(testOutbox().map((m) => m.to)).toEqual([user.email]);
  });

  it("allows three requests an hour per address, then says when to retry, whether or not it has an account", async () => {
    for (const email of [(await newLearner()).email, `nobody-${uniq()}@test.local`]) {
      for (let i = 0; i < 3; i++) {
        state.ip = `203.0.113.${uniq()}`;
        expect(await forgotPasswordAction(undefined, form({ email }))).toEqual({ sent: true });
      }
      const fourth = await forgotPasswordAction(undefined, form({ email }));
      expect(fourth?.error).toMatch(/^Too many attempts\. Try again in (59|60) minutes\.$/);
    }
  });

  it("allows twenty requests an hour per IP across addresses", async () => {
    for (let i = 0; i < 20; i++) {
      expect(await forgotPasswordAction(undefined, form({ email: `walk-${uniq()}@test.local` }))).toEqual({
        sent: true,
      });
    }
    expect((await forgotPasswordAction(undefined, form({ email: `walk-${uniq()}@test.local` })))?.error).toMatch(
      /^Too many attempts/,
    );
  });

  it("rejects something that isn't an email without counting it", async () => {
    expect((await forgotPasswordAction(undefined, form({ email: "maria" })))?.error).toBe(
      "Enter a valid email address.",
    );
  });
});

describe("resetPasswordAction", () => {
  it("checks the password rule before using the link, then sends the learner to log in", async () => {
    const user = await newLearner();
    await forgotPasswordAction(undefined, form({ email: user.email }));
    await flush();
    const token = /token=([^\s]+)/.exec(testOutbox()[0]!.text)![1]!;
    expect(await resetPasswordAction(undefined, form({ token, password: "short" }))).toEqual({
      error: "Use at least 8 characters.",
    });
    await expect(resetPasswordAction(undefined, form({ token, password: "a-brand-new-password" }))).rejects.toThrow(
      "redirect:/login?reset=1",
    );
    expect((await resetPasswordAction(undefined, form({ token, password: "a-brand-new-password" })))?.expired).toBe(
      true,
    );
  });
});

describe("resendVerificationAction", () => {
  it("allows five resends an hour per learner", async () => {
    const user = await newLearner();
    state.user = user;
    for (let i = 0; i < 5; i++) expect((await resendVerificationAction())?.ok).toBe(true);
    expect(testOutbox()).toHaveLength(5);
    const sixth = await resendVerificationAction();
    expect(sixth).toEqual({ ok: false, message: expect.stringMatching(/^Too many attempts/) });
    expect(testOutbox()).toHaveLength(5);
  });

  it("allows twenty resends an hour per IP across learners", async () => {
    for (let i = 0; i < 20; i++) {
      state.user = await newLearner();
      expect((await resendVerificationAction())?.ok).toBe(true);
    }
    state.user = await newLearner();
    expect((await resendVerificationAction())?.message).toMatch(/^Too many attempts/);
  });
});

describe("changeEmailAction", () => {
  it("needs the current password, and counts wrong ones against a daily limit", async () => {
    const user = await newLearner();
    state.user = user;
    const next = `next-${uniq()}@test.local`;
    for (let i = 0; i < 4; i++) {
      expect((await changeEmailAction(undefined, form({ email: next, password: "wrong" })))?.error).toBe(
        "That password isn’t right.",
      );
    }
    expect(await changeEmailAction(undefined, form({ email: next, password: PASSWORD }))).toEqual({ sent: next });
    await flush();
    expect(testOutbox().map((m) => m.to)).toEqual([user.email, next]);
    expect((await changeEmailAction(undefined, form({ email: next, password: PASSWORD })))?.error).toMatch(
      /^Too many attempts/,
    );
  });

  it("gives the same answer for an address another account has, and sends it nothing", async () => {
    const [user, other] = [await newLearner(), await newLearner()];
    state.user = user;
    expect(await changeEmailAction(undefined, form({ email: other.email, password: PASSWORD }))).toEqual({
      sent: other.email,
    });
    await flush();
    expect(testOutbox().map((m) => m.to)).toEqual([user.email]);
  });
});
