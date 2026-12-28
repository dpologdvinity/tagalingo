"use server";
/**
 * Server actions for the placement test, unit checkpoints and test-outs (`src/server/assessment.ts`).
 * Like the lesson actions they validate input, re-check the session and return a typed result.
 * An answer's verdict is never returned: `answerTestAction` sends only the next question. (A placement's
 * next question, and the point where it ends, do depend on the answers.)
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "@/server/session";
import { LessonError } from "@/server/lessons";
import {
  answerTest,
  finishTest,
  startTest,
  type StartedTest,
  type TestProgress,
  type TestResult,
} from "@/server/assessment";
import type { ActionResult } from "./lesson";

const id = z.string().min(1).max(64);

const spec = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("placement") }),
  z.object({ kind: z.literal("checkpoint"), unitId: id }),
  z.object({ kind: z.literal("testout"), unitId: id }),
]);

/** What the test screens send to start a test; the kinds are lower-case on the wire. */
export type TestRequest = z.infer<typeof spec>;

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof LessonError) return { ok: false, code: e.code, message: e.message };
    console.error(e);
    return { ok: false, code: "server_error", message: "Something went wrong. Try again." };
  }
}

async function userOrError() {
  const user = await getCurrentUser();
  if (!user) throw new LessonError("not_found", "Your session has ended. Log in again to keep going.");
  return user;
}

export async function startTestAction(request: unknown): Promise<ActionResult<StartedTest>> {
  return run(async () => {
    const user = await userOrError();
    const parsed = spec.parse(request);
    return startTest(
      user,
      parsed.kind === "placement"
        ? { kind: "PLACEMENT" }
        : { kind: parsed.kind === "checkpoint" ? "CHECKPOINT" : "TESTOUT", unitId: parsed.unitId },
    );
  });
}

export async function answerTestAction(
  attemptId: string,
  exerciseId: string,
  answer: unknown,
): Promise<ActionResult<TestProgress>> {
  return run(async () => {
    const user = await userOrError();
    if (JSON.stringify(answer ?? null).length > 4000) throw new LessonError("invalid", "That answer is too long.");
    return answerTest(user.id, id.parse(attemptId), id.parse(exerciseId), answer);
  });
}

export async function finishTestAction(attemptId: string): Promise<ActionResult<TestResult>> {
  const result = await run(async () => finishTest((await userOrError()).id, id.parse(attemptId)));
  if (result.ok) revalidatePath("/", "layout"); // the path, gems and achievements changed
  return result;
}
