"use server";
/**
 * Speed-round server actions, called by the challenge screen. They validate their inputs, re-check the
 * session and return a typed result instead of throwing, like the lesson actions. The finish carries
 * only the round id and the client's score; the server judges both (see `server/challenge`).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ChallengeError, finishRound, startRound, type RoundResult, type StartedRound } from "@/server/challenge";
import { getCurrentUser } from "@/server/session";
import type { ActionResult } from "./lesson";

async function run<T>(fn: (userId: string) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false, code: "session", message: "Your session has ended. Log in again to keep playing." };
    return { ok: true, data: await fn(user.id) };
  } catch (e) {
    if (e instanceof ChallengeError) return { ok: false, code: e.code, message: e.message };
    console.error(e);
    return { ok: false, code: "server_error", message: "Something went wrong saving your round. Try again." };
  }
}

export async function startChallengeAction(): Promise<ActionResult<StartedRound>> {
  return run((userId) => startRound(userId));
}

const finishInput = z.object({ roundId: z.string().min(1).max(64), score: z.number().int().min(0).max(100_000) });

export async function finishChallengeAction(roundId: string, score: number): Promise<ActionResult<RoundResult>> {
  const parsed = finishInput.safeParse({ roundId, score });
  if (!parsed.success) return { ok: false, code: "invalid", message: "That score isn't valid." };
  const result = await run((userId) => finishRound(userId, parsed.data.roundId, parsed.data.score));
  if (result.ok) revalidatePath("/", "layout"); // XP, the boost chip, the league and the best all changed
  return result;
}
