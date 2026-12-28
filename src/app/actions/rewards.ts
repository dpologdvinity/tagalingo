"use server";
/**
 * Rewards server actions: claiming daily quests and buying shop items. They are plain form actions
 * (`useActionState`), so they validate their input with zod, re-check the session, and return a
 * learner-facing message instead of throwing.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { BOOST } from "@/lib/game/boost";
import { isQuestKey } from "@/lib/game/quests";
import { SHOP_ITEM_IDS } from "@/lib/game/shop";
import { claimQuest } from "@/server/quests";
import { RewardsError } from "@/server/rewards-error";
import { getCurrentUser } from "@/server/session";
import { buyShopItem } from "@/server/shop";

/** What a rewards form shows after submitting; null before the first submit. */
export type RewardsActionState = {
  ok: boolean;
  message: string;
  /** The claim also unlocked an achievement tier (celebrated with confetti). */
  unlocked?: boolean;
} | null;

const GENERIC_FAILURE = "Something went wrong. Try again.";
const SIGNED_OUT = "Your session has ended. Log in again.";

/** Run `fn` for the signed-in learner and map its outcome to an action state. */
async function run(
  fn: (userId: string) => Promise<string | { message: string; unlocked: boolean }>,
): Promise<RewardsActionState> {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false, message: SIGNED_OUT };
    const done = await fn(user.id);
    revalidatePath("/", "layout"); // the balance, quests and header all changed
    return typeof done === "string" ? { ok: true, message: done } : { ok: true, ...done };
  } catch (e) {
    if (e instanceof RewardsError) return { ok: false, message: e.message };
    console.error(e);
    return { ok: false, message: GENERIC_FAILURE };
  }
}

const claimInput = z.object({ questKey: z.string().refine(isQuestKey) });

export async function claimQuestAction(_prev: RewardsActionState, formData: FormData): Promise<RewardsActionState> {
  const parsed = claimInput.safeParse({ questKey: formData.get("questKey") });
  if (!parsed.success || !isQuestKey(parsed.data.questKey)) return { ok: false, message: "That quest doesn't exist." };
  const key = parsed.data.questKey;
  return run(async (userId) => {
    const { gems, achievements, boostMinutes } = await claimQuest(userId, key);
    const unlocked = achievements.map((a) => `${a.title}, tier ${a.tier} (+${a.gems} gems)`);
    return {
      message:
        `+${gems} gems claimed.` +
        (boostMinutes > 0 ? ` All three quests done: Double XP for ${boostMinutes} minutes!` : "") +
        (unlocked.length > 0 ? ` Achievement unlocked: ${unlocked.join("; ")}.` : ""),
      unlocked: unlocked.length > 0,
    };
  });
}

const buyInput = z.object({ item: z.enum(SHOP_ITEM_IDS), requestId: z.uuid() });

export async function buyItemAction(_prev: RewardsActionState, formData: FormData): Promise<RewardsActionState> {
  const parsed = buyInput.safeParse({ item: formData.get("item"), requestId: formData.get("requestId") });
  if (!parsed.success) return { ok: false, message: "That purchase isn't available." };
  const { item, requestId } = parsed.data;
  return run(async (userId) => {
    const bought = await buyShopItem(userId, item, requestId);
    const unlocked = bought.achievements.map((a) => `${a.title}, tier ${a.tier} (+${a.gems} gems)`);
    const message =
      item === "streak_freeze"
        ? "Streak freeze added."
        : item === "heart_refill"
          ? "Hearts refilled."
          : `Double XP for ${BOOST.minutes} minutes. Go learn!`;
    return unlocked.length > 0
      ? { message: `${message} Achievement unlocked: ${unlocked.join("; ")}.`, unlocked: true }
      : message;
  });
}
