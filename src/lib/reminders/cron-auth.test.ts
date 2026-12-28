import { describe, expect, it } from "vitest";
import { isAuthorizedCron } from "./cron-auth";

const secret = "s".repeat(44);

describe("isAuthorizedCron", () => {
  it("accepts exactly `Bearer <secret>`", () => {
    expect(isAuthorizedCron(`Bearer ${secret}`, secret)).toBe(true);
  });

  it("refuses anything else", () => {
    for (const header of [
      null,
      "",
      secret,
      `Basic ${secret}`,
      `bearer ${secret}`,
      `Bearer ${secret} `,
      `Bearer ${secret}x`,
      `Bearer ${secret.slice(1)}`,
      "Bearer ",
    ]) {
      expect(isAuthorizedCron(header, secret), String(header)).toBe(false);
    }
  });
});
