import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { DAILY_GOALS } from "@/lib/game/goals";
import { DEFAULT_DAILY_GOAL_XP, LEARNING_REASONS, ONBOARDING_GOALS, welcomeFor } from "./onboarding";

describe("onboarding choices", () => {
  it("offers the same goals as settings, and the default is one of them", () => {
    expect(ONBOARDING_GOALS).toBe(DAILY_GOALS);
    expect(DAILY_GOALS.map((g) => g.xp)).toContain(DEFAULT_DAILY_GOAL_XP);
  });

  it("keeps the skip default equal to the schema default", () => {
    const schema = fs.readFileSync("prisma/schema.prisma", "utf8");
    expect(/dailyGoalXp\s+Int\s+@default\((\d+)\)/.exec(schema)?.[1]).toBe(String(DEFAULT_DAILY_GOAL_XP));
  });

  it("has a unique id and a welcome line for every reason", () => {
    expect(new Set(LEARNING_REASONS.map((r) => r.id)).size).toBe(LEARNING_REASONS.length);
    for (const r of LEARNING_REASONS) expect(welcomeFor(r.id)).toBe(r.welcome);
  });

  it("falls back to a general welcome", () => {
    expect(welcomeFor(null)).toMatch(/^Welcome to Tagalingo/);
    expect(welcomeFor("nonsense")).toBe(welcomeFor(undefined));
  });
});
