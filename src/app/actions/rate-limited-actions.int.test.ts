/**
 * Integration tests that the sign-up and "Generate drafts" server actions are rate limited, with the
 * right copy. Request context (headers, session, Auth.js sign-in) is mocked; the database is real.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ip: "198.51.100.1", user: { id: "u1", email: "r@test.local", isReviewer: true } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": state.ip }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => ({ signIn: vi.fn(async () => undefined), signOut: vi.fn() }));
vi.mock("@/server/session", () => ({ getCurrentUser: async () => state.user }));
vi.mock("@/server/after-response", () => ({ afterResponse: vi.fn() }));
vi.mock("@/lib/content/persist", () => ({ generateDraftsForLesson: vi.fn(async () => ({ created: 1, rejected: 0 })) }));

import { db } from "@/lib/db";
import { signupAction } from "./auth";
import { generateDraftsAction } from "./studio";

let n = 0;
const uniq = () => `${Date.now()}-${n++}`;
const signupForm = () => {
  const f = new FormData();
  f.set("name", "Sign Up");
  f.set("email", `signup-${uniq()}@test.local`);
  f.set("password", "correct-horse-battery");
  return f;
};

describe("signupAction", () => {
  beforeEach(() => {
    state.ip = `203.0.113.${uniq()}`;
  });

  it("allows five sign-ups an hour per IP, then shows the limit copy", async () => {
    for (let i = 0; i < 5; i++) expect((await signupAction(undefined, signupForm()))?.error).toBeUndefined();
    const sixth = await signupAction(undefined, signupForm());
    expect(sixth?.error).toMatch(/^Too many attempts\. Try again in (59|60) minutes?\.$/);
    expect(await db.user.count({ where: { email: sixth?.fields?.email } })).toBe(0);
  });

  it("keeps validation errors from using up the allowance", async () => {
    const bad = signupForm();
    bad.set("password", "short");
    for (let i = 0; i < 8; i++) expect((await signupAction(undefined, bad))?.error).toBe("Use at least 8 characters.");
    expect((await signupAction(undefined, signupForm()))?.error).toBeUndefined();
  });

  it("limits each address separately", async () => {
    for (let i = 0; i < 6; i++) await signupAction(undefined, signupForm());
    state.ip = `203.0.113.${uniq()}`;
    expect((await signupAction(undefined, signupForm()))?.error).toBeUndefined();
  });
});

describe("generateDraftsAction", () => {
  it("allows twenty generations an hour per reviewer, then says when to retry", async () => {
    const skill = await db.skill.findFirstOrThrow();
    state.user = { id: `reviewer-${uniq()}`, email: "r@test.local", isReviewer: true };
    for (let i = 0; i < 20; i++) expect((await generateDraftsAction(skill.id, 1)).ok).toBe(true);
    const limited = await generateDraftsAction(skill.id, 1);
    expect(limited.ok).toBe(false);
    expect(limited.message).toMatch(/^Draft generation limit reached\. Try again in (59|60) minutes\.$/);
    // Another reviewer is unaffected.
    state.user = { id: `reviewer-${uniq()}`, email: "r2@test.local", isReviewer: true };
    expect((await generateDraftsAction(skill.id, 1)).ok).toBe(true);
  });
});
