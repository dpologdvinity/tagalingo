/**
 * Unit tests for the failure paths of GET /api/health, with the database client mocked.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const queryRaw = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: { $queryRaw: queryRaw } }));

import pkg from "../../../../package.json";
import { GET } from "./route";

afterEach(() => {
  vi.useRealTimers();
  queryRaw.mockReset();
});

describe("GET /api/health when the database is unhealthy", () => {
  it("answers 503 with no internal detail when the query fails", async () => {
    queryRaw.mockRejectedValue(new Error("connect ECONNREFUSED 10.1.2.3:5432"));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "error", db: "down" });
  });

  it("answers 503 when the query hangs past the 2 s timeout", async () => {
    vi.useFakeTimers();
    queryRaw.mockReturnValue(new Promise(() => undefined));
    const pending = GET();
    await vi.advanceTimersByTimeAsync(2100);
    expect((await pending).status).toBe(503);
  });

  it("answers ok with the package version when the query succeeds", async () => {
    queryRaw.mockResolvedValue([{ "?column?": 1 }]);
    const body = await (await GET()).json();
    expect(body).toEqual({ status: "ok", db: "ok", version: pkg.version });
  });
});
