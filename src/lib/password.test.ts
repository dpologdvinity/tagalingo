import { describe, expect, it } from "vitest";
import { passwordSchema } from "./password";

describe("passwordSchema", () => {
  it("needs 8 to 200 characters, with the copy the forms show", () => {
    expect(passwordSchema.safeParse("1234567").error?.issues[0]?.message).toBe("Use at least 8 characters.");
    expect(passwordSchema.safeParse("x".repeat(201)).error?.issues[0]?.message).toBe("Use at most 200 characters.");
    expect(passwordSchema.safeParse("12345678").success).toBe(true);
  });

  it("keeps spaces: a passphrase is a good password", () => {
    expect(passwordSchema.parse("  four words here  ")).toBe("  four words here  ");
  });
});
