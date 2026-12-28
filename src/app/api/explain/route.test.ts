/** Unit tests for POST /api/explain: session, input validation, and how service errors map to statuses. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const getCurrentUser = vi.hoisted(() => vi.fn());
const explainAnswer = vi.hoisted(() => vi.fn());
vi.mock("@/server/session", () => ({ getCurrentUser }));
vi.mock("@/server/explain", async () => {
  class ExplainError extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { explainAnswer, ExplainError };
});

import { ExplainError } from "@/server/explain";
import { POST } from "./route";

const body = { attemptId: "a1", exerciseId: "e1", requestId: "r1" };
const JSON_TYPE = { "content-type": "application/json" };
const post = (payload: unknown) =>
  POST(
    new Request("http://localhost/api/explain", { method: "POST", headers: JSON_TYPE, body: JSON.stringify(payload) }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  getCurrentUser.mockResolvedValue({ id: "u1" });
});

describe("POST /api/explain", () => {
  it("answers 401 without a session and explains nothing", async () => {
    getCurrentUser.mockResolvedValue(null);
    expect((await post(body)).status).toBe(401);
    expect(explainAnswer).not.toHaveBeenCalled();
  });

  it("answers 400 to a malformed body", async () => {
    expect((await post({ attemptId: "a1" })).status).toBe(400);
    expect((await post({ ...body, requestId: "x".repeat(65) })).status).toBe(400);
    const notJson = await POST(
      new Request("http://localhost/api/explain", { method: "POST", headers: JSON_TYPE, body: "{" }),
    );
    expect(notJson.status).toBe(400);
    const huge = new Request("http://localhost/api/explain", {
      method: "POST",
      headers: { ...JSON_TYPE, "content-length": "5000" },
      body: JSON.stringify({ ...body, pad: "x".repeat(4900) }),
    });
    expect((await POST(huge)).status).toBe(413);
    // A streamed body with no Content-Length is cut off at the cap too.
    const stream = new ReadableStream({
      start(controller) {
        for (let i = 0; i < 10; i++) controller.enqueue(new TextEncoder().encode("x".repeat(500)));
        controller.close();
      },
    });
    const chunked = new Request("http://localhost/api/explain", {
      method: "POST",
      headers: JSON_TYPE,
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect((await POST(chunked)).status).toBe(413);
    expect(explainAnswer).not.toHaveBeenCalled();
  });

  it("answers 415 to a body that isn't sent as JSON, so a cross-site form can't post one", () =>
    Promise.all(
      [undefined, "text/plain", "application/x-www-form-urlencoded"].map(async (type) => {
        const headers: Record<string, string> = type ? { "content-type": type } : {};
        const res = await POST(
          new Request("http://localhost/api/explain", { method: "POST", headers, body: JSON.stringify(body) }),
        );
        expect(res.status, String(type)).toBe(415);
      }),
    ).then(() => expect(explainAnswer).not.toHaveBeenCalled()));

  it("accepts JSON with a charset", async () => {
    explainAnswer.mockResolvedValue({ summary: "Because." });
    const res = await POST(
      new Request("http://localhost/api/explain", {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify(body),
      }),
    );
    expect(res.status).toBe(200);
  });

  it("explains for the session's learner, as a private, non-cacheable response", async () => {
    explainAnswer.mockResolvedValue({ summary: "Because." });
    const res = await post(body);
    expect(explainAnswer).toHaveBeenCalledExactlyOnceWith("u1", body);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ explanation: { summary: "Because." } });
  });

  it("maps an unanswered exercise to 404 and a spent bucket to 429", async () => {
    explainAnswer.mockRejectedValueOnce(new ExplainError("not_found", "Answer this exercise first."));
    const missing = await post(body);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Answer this exercise first." });
    explainAnswer.mockRejectedValueOnce(new ExplainError("rate_limited", "Slow down."));
    expect((await post(body)).status).toBe(429);
  });

  it("answers 500 without details when something else breaks", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    explainAnswer.mockRejectedValue(new Error("db down"));
    const res = await post(body);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toMatch(/db down/);
    logged.mockRestore();
  });
});
