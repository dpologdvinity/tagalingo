/**
 * Guard: `recordDailyActivity` (src/server/activity.ts) is the only writer of `DailyActivity`. It stamps
 * `goalMet`, which friend streaks and the monthly "goal days" challenge read, so a session that wrote the row
 * any other way would reach the goal without it counting. This scans the app's source for a direct write
 * (Prisma or raw SQL) anywhere else; a new XP source must call the helper instead.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "..");
const WRITER = path.join(SRC, "server", "activity.ts");
/** A Prisma write on the model, or a raw INSERT/UPDATE of its table. */
const WRITE =
  /\.dailyActivity\s*\.\s*(create|createMany|upsert|update|updateMany)\b|(INSERT\s+INTO|UPDATE)\s+"DailyActivity"/gi;

/** Every .ts/.tsx file under `dir`, skipping the generated client and tests. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "generated" ? [] : sources(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

/** `file:line` of each direct write in `text` (matched across line breaks, so a chain split over lines counts). */
function directWrites(file: string, text: string): string[] {
  return [...text.matchAll(WRITE)].map(
    (m) => `${path.relative(SRC, file)}:${text.slice(0, m.index).split("\n").length}`,
  );
}

describe("DailyActivity writers", () => {
  it("recognises a direct write", () => {
    expect(directWrites(path.join(SRC, "x.ts"), "  await tx.dailyActivity.upsert({ where })")).toEqual(["x.ts:1"]);
    expect(directWrites(path.join(SRC, "x.ts"), 'await tx.$executeRaw`UPDATE "DailyActivity" SET xp = 1`')).toEqual([
      "x.ts:1",
    ]);
    expect(directWrites(path.join(SRC, "x.ts"), "const a = 1;\nawait tx.dailyActivity\n  .update({ where })")).toEqual([
      "x.ts:2",
    ]);
    expect(directWrites(path.join(SRC, "x.ts"), "await tx.dailyActivity.findMany({ where })")).toEqual([]);
  });

  it("only recordDailyActivity writes DailyActivity", () => {
    const offenders = sources(SRC)
      .filter((f) => f !== WRITER)
      .flatMap((f) => directWrites(f, readFileSync(f, "utf8")));
    expect(offenders, "write DailyActivity through recordDailyActivity in src/server/activity.ts").toEqual([]);
  });
});
