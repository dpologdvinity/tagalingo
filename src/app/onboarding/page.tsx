/** First-run onboarding. Learners who already finished or skipped it go straight to the path. */
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireUser } from "@/server/session";
import { OnboardingFlow } from "./onboarding-flow";

export const metadata: Metadata = { title: "Welcome" };

export default async function OnboardingPage() {
  const user = await requireUser();
  if (user.onboardedAt) redirect("/learn");
  return <OnboardingFlow name={user.name} />;
}
