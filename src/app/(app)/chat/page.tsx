import type { Metadata } from "next";
import { ConversationList } from "@/components/conversation-list";
import { ButtonLink } from "@/components/ui";
import { MARKET_LISTENING } from "@/lib/chat/market-listening";
import { selectChatTutor } from "@/lib/chat/tutor";
import { requireUser } from "@/server/session";
import { ChatRoom } from "./chat-room";
import { MarketRoom } from "./market-room";
import { MarketRetelling } from "./market-retelling";

export const metadata: Metadata = { title: "Chat with Tala" };

export default async function ChatPage({ searchParams }: PageProps<"/chat">) {
  await requireUser();
  const { scene } = await searchParams;
  if (scene === "market-listening") {
    return (
      <div className="space-y-4">
        <header>
          <h1 className="font-display text-4xl">Listen at the market</h1>
          <p className="mt-1 text-ink-soft">Listen to the exchange, then retell what happened in your own Tagalog.</p>
        </header>
        <ConversationList dialogues={[MARKET_LISTENING]} />
        <section aria-labelledby="market-details" className="space-y-3">
          <h2 id="market-details" className="font-display text-2xl">
            Listen for these details
          </h2>
          <ul className="list-disc space-y-1 pl-5">
            {MARKET_LISTENING.prompts.map((prompt) => (
              <li key={prompt}>{prompt}</li>
            ))}
          </ul>
          <MarketRetelling />
        </section>
        <ButtonLink href="/chat" variant="secondary">
          Back to Chat with Tala
        </ButtonLink>
      </div>
    );
  }
  if (scene === "market") {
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
          Practise a real conversation. Reply in Tagalog. Tala answers, reads her replies aloud and points out small
          mistakes.
          {offline && " (Offline mode: Tala knows the basics, like greetings, names, food and goodbyes.)"}
        </p>
      </header>
      <div className="flex flex-wrap gap-3">
        <ButtonLink href="/chat?scene=market" variant="secondary">
          Try the market role-play
        </ButtonLink>
        <ButtonLink href="/chat?scene=market-listening" variant="secondary">
          Listen at the market
        </ButtonLink>
      </div>
      <ChatRoom />
    </div>
  );
}
