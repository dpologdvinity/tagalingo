import { describe, expect, it } from "vitest";
import { TOKEN_PAGES, securityHeaders, tokenPageHeaders } from "./security-headers";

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

describe("tokenPageHeaders", () => {
  it("keep an emailed link's token out of Referer headers and caches on the pages that take one", () => {
    expect(TOKEN_PAGES).toEqual(["/reset-password", "/verify-email"]);
    expect(Object.fromEntries(tokenPageHeaders().map((h) => [h.key, h.value]))).toEqual({
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    });
  });
});
