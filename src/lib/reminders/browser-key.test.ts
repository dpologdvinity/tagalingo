import { describe, expect, it } from "vitest";
import { applicationServerKey, isSameKey } from "./browser-key";

const publicKey = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 0xfb)]).toString("base64url");

describe("applicationServerKey", () => {
  it("decodes the URL-safe base64 VAPID public key to the bytes pushManager.subscribe wants", () => {
    const bytes = applicationServerKey(publicKey);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(bytes).equals(Buffer.from(publicKey, "base64url"))).toBe(true);
  });
});

describe("isSameKey", () => {
  it("compares a subscription's key with the server's", () => {
    const key = applicationServerKey(publicKey);
    expect(isSameKey(key.slice().buffer, key)).toBe(true);
    const other = key.slice();
    other[10] ^= 1;
    expect(isSameKey(other.buffer, key)).toBe(false);
    expect(isSameKey(new ArrayBuffer(3), key)).toBe(false);
    expect(isSameKey(null, key)).toBe(false);
  });
});
