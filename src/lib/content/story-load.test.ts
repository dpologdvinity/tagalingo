import { describe, expect, it } from "vitest";
import { storyFixture } from "@/test/story-fixture";
import { parseStory, type StoryPayload } from "./story-schema";
import { planDroppedStory, planStoryLoad, type ExistingStoryVersion } from "./story-load";

const file = parseStory(storyFixture());
const edited: StoryPayload = {
  ...file.payload,
  steps: file.payload.steps.map((s, i) => (i === 0 ? { ...s, en: "Morning, at home." } : s)),
};
const version = (
  id: string,
  payload: StoryPayload,
  extra: Partial<ExistingStoryVersion> = {},
): ExistingStoryVersion => ({
  id,
  payload,
  status: "APPROVED",
  released: true,
  ...extra,
});

describe("planStoryLoad", () => {
  it("adds the first version of a new story", () => {
    const plan = planStoryLoad(file, []);
    expect(plan).toMatchObject({ add: true, retire: [], restore: null, released: [] });
    expect(plan.counts).toMatchObject({ added: 1, kept: 0 });
  });

  it("keeps the served version when the file has not changed", () => {
    const plan = planStoryLoad(file, [version("v1", file.payload)]);
    expect(plan).toMatchObject({ add: false, retire: [], restore: null, released: ["v1"] });
    expect(plan.counts).toMatchObject({ kept: 1, added: 0 });
  });

  it("does not see a reordered JSON object as an edit", () => {
    const reordered = JSON.parse(JSON.stringify({ steps: file.payload.steps, speakers: file.payload.speakers }));
    expect(planStoryLoad(file, [version("v1", reordered)]).counts.kept).toBe(1);
  });

  it("retires the served version and adds the edit, never rewriting it", () => {
    const plan = planStoryLoad({ ...file, payload: edited }, [version("v1", file.payload)]);
    expect(plan).toMatchObject({ add: true, retire: ["v1"], restore: null });
    expect(plan.counts).toMatchObject({ added: 1, retired: 1 });
  });

  it("restores a retired version when a release reverts to it", () => {
    const plan = planStoryLoad(file, [version("v1", file.payload, { status: "RETIRED" }), version("v2", edited)]);
    expect(plan).toMatchObject({ add: false, retire: ["v2"], restore: "v1", released: ["v1"] });
    expect(plan.counts).toMatchObject({ restored: 1, retired: 1 });
  });

  it("leaves a served version the release doesn't own alone, and says so", () => {
    const plan = planStoryLoad({ ...file, payload: edited }, [version("v1", file.payload, { released: false })]);
    expect(plan).toMatchObject({ add: false, retire: [], restore: null, released: [] });
    expect(plan.counts.conflicts).toEqual(["story sa-bahay (its served version was changed outside a release; kept)"]);
  });
});

describe("planDroppedStory", () => {
  it("retires the served version of a story the files no longer ship", () => {
    expect(planDroppedStory("sa-bahay", [version("v1", file.payload)])).toEqual({ retire: ["v1"], warning: null });
  });

  it("keeps one the release doesn't own, with a warning", () => {
    expect(planDroppedStory("sa-bahay", [version("v1", file.payload, { released: false })])).toEqual({
      retire: [],
      warning: "story sa-bahay is served but not in the release (kept)",
    });
  });

  it("has nothing to do for a story already retired", () => {
    expect(planDroppedStory("sa-bahay", [version("v1", file.payload, { status: "RETIRED" })])).toEqual({
      retire: [],
      warning: null,
    });
  });
});
