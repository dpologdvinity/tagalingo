/** Full-screen story reader. A locked story bounces back to the Stories page. */
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { StoryPlayer } from "@/components/story/story-player";
import { requireUser } from "@/server/session";
import { getStoryHeader, StoryError } from "@/server/stories";

export const metadata: Metadata = { title: "Story" };

export default async function StoryPage({ params }: PageProps<"/stories/[slug]">) {
  const { slug } = await params;
  const user = await requireUser();
  let header;
  try {
    header = await getStoryHeader(user.id, slug);
  } catch (e) {
    if (e instanceof StoryError && e.code === "locked") redirect("/stories");
    if (e instanceof StoryError) notFound();
    throw e;
  }
  return <StoryPlayer story={header} soundEffects={user.soundEffects} />;
}
