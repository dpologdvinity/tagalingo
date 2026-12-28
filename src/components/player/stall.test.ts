import { describe, expect, it, vi } from "vitest";
import { abandonUnlessLeaving } from "./stall";

describe("abandonUnlessLeaving", () => {
  it("abandons the stalled action while the learner is staying", () => {
    const abandon = vi.fn();
    abandonUnlessLeaving({ current: false }, abandon);
    expect(abandon).toHaveBeenCalledOnce();
  });

  it("does nothing once the learner has started leaving, so Quit is not cancelled", () => {
    const abandon = vi.fn();
    abandonUnlessLeaving({ current: true }, abandon);
    expect(abandon).not.toHaveBeenCalled();
  });
});
