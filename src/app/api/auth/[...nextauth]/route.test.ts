/** Unit tests for the Auth.js route: the session endpoint answers "signed out" for a session ended by a password reset. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const GET = vi.hoisted(() => vi.fn(async () => Response.json({ user: { name: "Maria", email: "m@example.com" } })));
const POST = vi.hoisted(() => vi.fn(async () => new Response("posted")));
const getCurrentUser = vi.hoisted(() => vi.fn());
vi.mock("@/auth", () => ({ handlers: { GET, POST } }));
vi.mock("@/server/session", () => ({ getCurrentUser }));

import { NextRequest } from "next/server";
import * as route from "./route";

const get = (path: string) => route.GET(new NextRequest(`http://localhost/api/auth/${path}`));

beforeEach(() => vi.clearAllMocks());

describe("GET /api/auth/*", () => {
  it("returns null from the session endpoint when the session is stale or gone, without reading the JWT's profile", async () => {
    getCurrentUser.mockResolvedValue(null);
    const response = await get("session");
    expect(await response.json()).toBeNull();
    expect(GET).not.toHaveBeenCalled();
  });

  it("hands a current session, and every other endpoint, to Auth.js", async () => {
    getCurrentUser.mockResolvedValue({ id: "u1" });
    expect((await (await get("session")).json()).user.name).toBe("Maria");
    getCurrentUser.mockResolvedValue(null);
    await get("csrf");
    expect(GET).toHaveBeenCalledTimes(2);
    expect(route.POST).toBe(POST);
  });
});
