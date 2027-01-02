"use server";
/**
 * Story server actions, called by the story player. They validate their inputs, re-check the session, and
 * return a typed result instead of throwing so the player can show a clear message (the shape the lesson
 * actions use, so `callResilient` retries them the same way).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/app/actions/lesson";
import type { LessonResult } from "@/server/lessons";
import { getCurrentUser } from "@/server/session";
import {
  answerStory,
  completeStory,
  startStory,
  StoryError,
  type StartedStory,
  type StoryFeedback,
} from "@/server/stories";

const id = z.string().min(1).max(64);
const slug = z.string().min(1).max(80);
const step = z.number().int().min(0).max(100);

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof StoryError) return { ok: false, code: e.code, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, code: "invalid", message: "That request isn't valid." };
    console.error(e);
    return { ok: false, code: "server_error", message: "Something went wrong saving your progress. Try again." };
  }
}

async function userOrError() {
  const user = await getCurrentUser();
  if (!user) throw new StoryError("not_found", "Your session has ended. Log in again to keep reading.");
  return user;
}

export async function startStoryAction(storySlug: string): Promise<ActionResult<StartedStory>> {
  return run(async () => startStory((await userOrError()).id, slug.parse(storySlug)));
}

export async function storyAnswerAction(
  attemptId: string,
  questionStep: number,
  answer: unknown,
  requestId: string,
): Promise<ActionResult<StoryFeedback>> {
  return run(async () => {
    const user = await userOrError();
    // Answers are tiny; refuse anything suspiciously large before touching the database.
    if (JSON.stringify(answer ?? null).length > 4000) throw new StoryError("invalid", "That answer is too long.");
    return answerStory(user.id, id.parse(attemptId), step.parse(questionStep), answer, id.parse(requestId));
  });
}

export async function completeStoryAction(attemptId: string): Promise<ActionResult<LessonResult>> {
  const result = await run(async () => completeStory((await userOrError()).id, id.parse(attemptId)));
  if (result.ok) revalidatePath("/", "layout"); // stats, quests, league and the Stories page all changed
  return result;
}
