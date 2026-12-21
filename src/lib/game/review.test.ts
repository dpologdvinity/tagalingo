import { describe, expect, it } from "vitest";
import { dueReviewIds } from "./review";

describe("dueReviewIds", () => {
  const now = new Date("2026-12-21T12:00:00Z");

  it("brings back a miss after one day and a correct first answer after seven", () => {
    const answeredAt = new Date("2026-12-20T12:00:00Z");
    const answers = [
      { exerciseId: "missed", correct: false, answeredAt },
      { exerciseId: "known", correct: true, answeredAt },
    ];
    expect(dueReviewIds(answers, new Date(now.getTime() - 1))).toEqual([]);
    expect(dueReviewIds(answers, now)).toEqual(["missed"]);
    expect(dueReviewIds(answers, new Date("2026-12-27T12:00:00Z"))).toEqual(["missed", "known"]);
  });

  it("puts the most overdue reviews first and orders ties consistently", () => {
    expect(
      dueReviewIds(
        [
          { exerciseId: "b", correct: false, answeredAt: new Date("2026-12-20T09:00:00Z") },
          { exerciseId: "a", correct: false, answeredAt: new Date("2026-12-20T09:00:00Z") },
          { exerciseId: "older", correct: true, answeredAt: new Date("2026-12-12T15:00:00Z") },
        ],
        now,
      ),
    ).toEqual(["older", "a", "b"]);
  });
});
