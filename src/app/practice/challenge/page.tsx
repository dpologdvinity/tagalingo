/**
 * Speed round: /practice/challenge. Match as many Tagalog words with their meanings as you can before
 * the clock runs out, using words from finished lessons. Full-screen like a lesson; the server keeps the
 * clock and pays the XP (see `server/challenge`).
 */
import type { Metadata } from "next";
import { getChallengeCard } from "@/server/challenge";
import { requireUser } from "@/server/session";
import { ChallengeRound } from "./challenge-round";

export const metadata: Metadata = { title: "Speed round" };

export default async function ChallengePage() {
  const user = await requireUser();
  const card = await getChallengeCard(user.id);
  return (
    <ChallengeRound best={card.best} canPlay={card.canPlay} seconds={card.seconds} soundEffects={user.soundEffects} />
  );
}
