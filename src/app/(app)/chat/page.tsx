import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui";
import { selectChatTutor } from "@/lib/chat/tutor";
import { requireUser } from "@/server/session";
import { ChatRoom } from "./chat-room";
import { MarketRoom } from "./market-room";

export const metadata: Metadata = { title: "Chat with Tala" };

export default async function ChatPage({ searchParams }: PageProps<"/chat">) {
  await requireUser();
  if ((await searchParams).scene === "market") {
    return (
      <div className="space-y-4">
        <header>
          <h1 className="font-display text-4xl">Sa Palengke</h1>
          <p className="mt-1 text-ink-soft">
            Tala is selling fruit. Ask for mangoes, find out the price of what’s available, and decide whether to buy.
          </p>
        </header>
        <MarketRoom />
        <ButtonLink href="/chat" variant="secondary">
          Back to Chat with Tala
        </ButtonLink>
      </div>
    );
  }
  const offline = selectChatTutor().name === "stub";
  return (
    <div className="space-y-4">
      <header>
        <h1 className="font-display text-4xl">Chat with Tala</h1>
        <p className="mt-1 text-ink-soft">
          Practise a real conversation. Write in Tagalog; Tala answers, reads her replies aloud and points out small
          mistakes.
          {offline && " (Offline mode: Tala knows the basics, like greetings, names, food and goodbyes.)"}
        </p>
      </header>
      <ButtonLink href="/chat?scene=market" variant="secondary">
        Try the market role-play
      </ButtonLink>
      <ChatRoom />
    </div>
  );
}
