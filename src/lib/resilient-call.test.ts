/**
 * Tests for `callResilient`: transient failures (a thrown error, a timeout, a server_error result) are
 * retried once after a backoff; real results, including rejections like "no_hearts", pass straight through.
 */
import { describe, expect, it, vi } from "vitest";
import { CONNECTION_LOST, callResilient } from "./resilient-call";

const fast = { timeoutMs: 50, retries: 1, backoffMs: 0 };

describe("callResilient", () => {
  it("returns the first result untouched", async () => {
    const fn = vi.fn().mockResolvedValue({ ok: true, data: 1 });
    expect(await callResilient(fn, fast)).toEqual({ ok: true, data: 1 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does not retry a deliberate refusal", async () => {
    const fn = vi.fn().mockResolvedValue({ ok: false, code: "not_in_progress", message: "over" });
    expect(await callResilient(fn, fast)).toMatchObject({ code: "not_in_progress" });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries once after a thrown network error", async () => {
    const fn = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue({ ok: true });
    expect(await callResilient(fn, fast)).toEqual({ ok: true });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("retries a server_error result", async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, code: "server_error", message: "x" })
      .mockResolvedValue({ ok: true });
    expect(await callResilient(fn, fast)).toEqual({ ok: true });
  });

  it("treats a call that never answers as lost after the timeout", async () => {
    const fn = vi.fn(() => new Promise<never>(() => {}));
    expect(await callResilient(fn, fast)).toBe(CONNECTION_LOST);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("tells the caller to abandon each call that timed out, but not one that failed fast", async () => {
    const onTimeout = vi.fn();
    const hung = vi.fn(() => new Promise<never>(() => {}));
    expect(await callResilient(hung, { ...fast, onTimeout })).toBe(CONNECTION_LOST);
    expect(onTimeout).toHaveBeenCalledTimes(2);
    onTimeout.mockClear();
    const refused = vi.fn().mockRejectedValue(new TypeError("offline"));
    await callResilient(refused, { ...fast, onTimeout });
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it("gives up after the retries are used", async () => {
    const fn = vi.fn().mockRejectedValue(new TypeError("offline"));
    expect(await callResilient(fn, fast)).toBe(CONNECTION_LOST);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
