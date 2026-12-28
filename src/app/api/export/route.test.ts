/** Unit tests for GET /api/export: signed-out callers get 401, and the export is always built for the session's learner. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const getCurrentUser = vi.hoisted(() => vi.fn());
const buildExport = vi.hoisted(() => vi.fn());
const consume = vi.hoisted(() => vi.fn());
vi.mock("@/server/session", () => ({ getCurrentUser }));
vi.mock("@/server/export", () => ({ buildExport }));
vi.mock("@/server/rate-limit-db", () => ({ consume }));

import { GET } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  consume.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
});

describe("GET /api/export", () => {
  it("answers 401 without a session and reads nothing", async () => {
    getCurrentUser.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(buildExport).not.toHaveBeenCalled();
  });

  it("exports the signed-in learner only, as a private, non-cacheable download", async () => {
    getCurrentUser.mockResolvedValue({ id: "u1" });
    buildExport.mockResolvedValue({ profile: { email: "me@test.local" } });
    const res = await GET();
    expect(buildExport).toHaveBeenCalledExactlyOnceWith("u1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="tagalingo-data-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ profile: { email: "me@test.local" } });
  });

  it("answers 429 with Retry-After when the learner downloads too often", async () => {
    getCurrentUser.mockResolvedValue({ id: "u1" });
    consume.mockResolvedValue({ allowed: false, retryAfterSeconds: 120 });
    const res = await GET();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("120");
    expect(buildExport).not.toHaveBeenCalled();
  });
});
