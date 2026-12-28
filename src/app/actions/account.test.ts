/** Unit tests for deleteAccountAction's guards: signed out, the demo account, rate limiting and the typed confirmation. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const getCurrentUser = vi.hoisted(() => vi.fn());
const consume = vi.hoisted(() => vi.fn());
const deleteAccount = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn());
vi.mock("@/server/session", () => ({ getCurrentUser }));
vi.mock("@/server/rate-limit-db", () => ({ consume }));
vi.mock("@/server/account", () => ({ deleteAccount }));
vi.mock("@/auth", () => ({ signOut }));

import { deleteAccountAction } from "./account";

const form = (confirm: string) => {
  const f = new FormData();
  f.set("confirm", confirm);
  return f;
};

beforeEach(() => {
  vi.resetAllMocks();
  consume.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
});

describe("deleteAccountAction", () => {
  it("refuses a signed-out caller", async () => {
    getCurrentUser.mockResolvedValue(null);
    expect((await deleteAccountAction(undefined, form("DELETE")))?.error).toMatch(/session/);
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("refuses the demo account before touching the limiter", async () => {
    getCurrentUser.mockResolvedValue({ id: "d", email: "demo@tagalingo.app" });
    expect((await deleteAccountAction(undefined, form("DELETE")))?.error).toMatch(/demo/);
    expect(consume).not.toHaveBeenCalled();
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("counts a wrong confirmation against the limit and deletes nothing", async () => {
    getCurrentUser.mockResolvedValue({ id: "u", email: "a@b.test" });
    expect((await deleteAccountAction(undefined, form("nope")))?.error).toMatch(/Type DELETE/);
    expect(consume).toHaveBeenCalledOnce();
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("stops when rate limited", async () => {
    getCurrentUser.mockResolvedValue({ id: "u", email: "a@b.test" });
    consume.mockResolvedValue({ allowed: false, retryAfterSeconds: 600 });
    expect((await deleteAccountAction(undefined, form("DELETE")))?.error).toMatch(/Too many attempts/);
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("deletes and signs out on a correct confirmation", async () => {
    const user = { id: "u", email: "a@b.test" };
    getCurrentUser.mockResolvedValue(user);
    await deleteAccountAction(undefined, form("DELETE"));
    expect(deleteAccount).toHaveBeenCalledWith(user);
    expect(signOut).toHaveBeenCalledWith({ redirectTo: "/?deleted=1" });
  });
});
