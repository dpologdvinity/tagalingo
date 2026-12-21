"use server";

import { isListeningScene, RETELLING_CHAR_LIMIT, type ListeningScene } from "@/lib/chat/listening-scenes";
import { getCurrentUser } from "@/server/session";

export type ListeningResult = { ok: true; facts: string[]; example: string } | { ok: false; message: string };

const REFERENCES: Record<ListeningScene, { facts: string[]; example: string }> = {
  "market-listening": {
    facts: ["The mangoes were sold out.", "The customer bought six bananas.", "The vendor gave back twenty pesos."],
    example: "Ubos na ang mangga. Bumili ang mamimili ng anim na saging. Dalawampung piso ang sukli niya.",
  },
  "bus-stop-listening": {
    facts: [
      "The passenger should wait at the stop across from the pharmacy.",
      "The next bus is at one thirty.",
      "The fare to the town hall is twenty pesos.",
    ],
    example: "Nasa tapat ng botika ang hintuan. Ala-una y medya ang susunod na bus. Dalawampung piso ang pamasahe.",
  },
};

/** Reveal the scene's reference retelling after the learner has written their own. */
export async function checkRetelling(scene: unknown, retelling: unknown): Promise<ListeningResult> {
  if (!(await getCurrentUser())) return { ok: false, message: "Sign in again to check your retelling." };
  if (!isListeningScene(scene)) return { ok: false, message: "Choose a listening conversation." };
  if (typeof retelling !== "string" || !retelling.trim() || retelling.length > RETELLING_CHAR_LIMIT) {
    return { ok: false, message: `Enter a retelling of up to ${RETELLING_CHAR_LIMIT} characters.` };
  }
  return { ok: true, ...REFERENCES[scene] };
}
