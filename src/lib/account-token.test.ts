import { describe, expect, it } from "vitest";
import {
  TOKEN_TTL_MS,
  createToken,
  hashVerifier,
  isExpired,
  parseToken,
  tokenExpiry,
  verifierMatches,
} from "./account-token";

describe("createToken", () => {
  it("makes a selector.verifier link token with 32 random bytes of verifier and stores only its hash", () => {
    const { token, selector, verifierHash } = createToken();
    const parsed = parseToken(token);
    expect(parsed?.selector).toBe(selector);
    expect(Buffer.from(parsed!.verifier, "base64url")).toHaveLength(32);
    expect(verifierHash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifierHash).toBe(hashVerifier(parsed!.verifier));
    expect(token).not.toContain(verifierHash);
  });

  it("never repeats", () => {
    const tokens = new Set(Array.from({ length: 200 }, () => createToken().token));
    expect(tokens.size).toBe(200);
  });
});

describe("parseToken", () => {
  it("rejects anything that isn't a well-formed token before it reaches the database", () => {
    const { token } = createToken();
    for (const bad of ["", "abc", token.replace(".", ""), `${token}x`, `${token}.x`, token.replace(/.$/, "+"), " "]) {
      expect(parseToken(bad)).toBeNull();
    }
    expect(parseToken(` ${token} `)).not.toBeNull();
  });
});

describe("verifierMatches", () => {
  it("accepts the right verifier and rejects any other, including a malformed stored hash", () => {
    const { token, verifierHash } = createToken();
    const { verifier } = parseToken(token)!;
    expect(verifierMatches(verifier, verifierHash)).toBe(true);
    expect(verifierMatches(parseToken(createToken().token)!.verifier, verifierHash)).toBe(false);
    expect(verifierMatches(verifier, "not-a-hash")).toBe(false);
  });
});

describe("expiry", () => {
  const now = new Date("2027-01-01T00:00:00Z");

  it("gives a reset link one hour and a verification or email-change link a day", () => {
    expect(TOKEN_TTL_MS.PASSWORD_RESET).toBe(60 * 60 * 1000);
    expect(TOKEN_TTL_MS.EMAIL_VERIFY).toBe(24 * 60 * 60 * 1000);
    expect(TOKEN_TTL_MS.EMAIL_CHANGE).toBe(24 * 60 * 60 * 1000);
    expect(tokenExpiry("PASSWORD_RESET", now).toISOString()).toBe("2027-01-01T01:00:00.000Z");
  });

  it("is expired from the expiry instant on", () => {
    const at = tokenExpiry("PASSWORD_RESET", now);
    expect(isExpired(at, new Date(at.getTime() - 1))).toBe(false);
    expect(isExpired(at, at)).toBe(true);
  });
});
