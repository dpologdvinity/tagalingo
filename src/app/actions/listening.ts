"use server";

import { RETELLING_CHAR_LIMIT } from "@/lib/chat/market-listening";
import { getCurrentUser } from "@/server/session";

export type ListeningResult = { ok: true; facts: string[]; example: string } | { ok: false; message: string };

/** Reveal the reference retelling after the learner has written their own. */
export async function checkMarketRetelling(retelling: unknown): Promise<ListeningResult> {
  if (!(await getCurrentUser())) return { ok: false, message: "Sign in again to check your retelling." };
  if (typeof retelling !== "string" || !retelling.trim() || retelling.length > RETELLING_CHAR_LIMIT) {
    return { ok: false, message: `Write a retelling of up to ${RETELLING_CHAR_LIMIT} characters.` };
  }
  return {
    ok: true,
    facts: ["The mangoes were sold out.", "The customer bought six bananas.", "The vendor gave back twenty pesos."],
    example: "Ubos na ang mangga. Bumili ang mamimili ng anim na saging. Dalawampung piso ang sukli niya.",
  };
}
