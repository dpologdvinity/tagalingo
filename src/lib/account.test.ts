import { describe, expect, it } from "vitest";
import { confirmsDeletion } from "./account";

describe("confirmsDeletion", () => {
  it("accepts DELETE, padded", () => {
    expect(confirmsDeletion("DELETE", "a@b.test")).toBe(true);
    expect(confirmsDeletion("  DELETE ", "a@b.test")).toBe(true);
  });

  it("accepts the account email in any case", () => {
    expect(confirmsDeletion("A@B.test", "a@b.test")).toBe(true);
  });

  it("refuses anything else, including an empty box and a lower-case word", () => {
    for (const typed of ["", "   ", "delete", "DELET", "other@b.test"])
      expect(confirmsDeletion(typed, "a@b.test")).toBe(false);
  });
});
