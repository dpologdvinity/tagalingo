import type { Metadata } from "next";
import { ConversationList } from "@/components/conversation-list";
import { ButtonLink } from "@/components/ui";
import { isListeningScene, LISTENING_SCENES } from "@/lib/chat/listening-scenes";
import { selectChatTutor } from "@/lib/chat/tutor";
import { requireUser } from "@/server/session";
import { ChatRoom } from "./chat-room";
import { MarketRoom } from "./market-room";
import { Retelling } from "./retelling";

export const metadata: Metadata = { title: "Chat with Tala" };

export default async function ChatPage({ searchParams }: PageProps<"/chat">) {
  await requireUser();
  const { scene } = await searchParams;
  if (isListeningScene(scene)) {
    const listening = LISTENING_SCENES[scene];
    return (
      <div className="space-y-4">
        <header>
          <h1 className="font-display text-4xl">{listening.heading}</h1>
          <p className="mt-1 text-ink-soft">Listen to the exchange, then retell what happened in your own Tagalog.</p>
        </header>
        <ConversationList key={scene} dialogues={[listening]} heading="h2" />
        <section aria-labelledby="listening-details" className="space-y-3">
          <h2 id="listening-details" className="font-display text-2xl">
            Listen for these details
          </h2>
          <ul className="list-disc space-y-1 pl-5">
            {listening.prompts.map((prompt) => (
              <li key={prompt}>{prompt}</li>
            ))}
          </ul>
          <Retelling key={scene} scene={scene} />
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
        {Object.entries(LISTENING_SCENES).map(([id, listening]) => (
          <ButtonLink key={id} href={`/chat?scene=${id}`} variant="secondary">
            {listening.heading}
          </ButtonLink>
        ))}
      </div>
      <ChatRoom />
    </div>
  );
}
