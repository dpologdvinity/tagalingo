import { describe, expect, it } from "vitest";
import { securityHeaders } from "./security-headers";

const asMap = (production: boolean) => Object.fromEntries(securityHeaders(production).map((h) => [h.key, h.value]));

describe("securityHeaders", () => {
  it("sends the framing, sniffing, referrer and permission headers", () => {
    expect(asMap(false)).toMatchObject({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
    });
  });

  it("sends HSTS only in production", () => {
    expect(asMap(false)["Strict-Transport-Security"]).toBeUndefined();
    expect(asMap(true)["Strict-Transport-Security"]).toBe("max-age=63072000; includeSubDomains");
  });
});
