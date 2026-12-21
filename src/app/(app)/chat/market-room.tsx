"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { CHAT_LIMITS } from "@/lib/chat/history";
import { MARKET_OPENING, replyAtMarket, type MarketTurn } from "@/lib/chat/market";
import { normalizeAnswer } from "@/lib/normalize";
import { useRecognitionSupported, useSpeechRecognition } from "@/lib/speech/client";
import { TalaBubble } from "./tala-bubble";

type Feedback = NonNullable<MarketTurn["understood"]> & { reply: string };

export function MarketRoom() {
  const [turn, setTurn] = useState(MARKET_OPENING);
  const [draft, setDraft] = useState("");
  const [lastReply, setLastReply] = useState("");
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [showHint, setShowHint] = useState(false);
  const [round, setRound] = useState(0);
  const [listening, setListening] = useState(false);
  const [speechStatus, setSpeechStatus] = useState("");
  const { listen, stop } = useSpeechRecognition();
  const canRecord = useRecognitionSupported();
  const mounted = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLHeadingElement>(null);
  const done = turn.state.stage === "done";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop();
    };
  }, [stop]);

  useEffect(() => {
    if (done) resultsRef.current?.focus();
    else if (round > 0) inputRef.current?.focus();
  }, [done, round]);

  async function record() {
    setListening(true);
    setSpeechStatus("Listening…");
    try {
      const transcript = await listen();
      if (!mounted.current) return;
      if (transcript) {
        setDraft(transcript.slice(0, CHAT_LIMITS.learnerChars));
        setSpeechStatus("Check the transcript before sending.");
      } else setSpeechStatus("Tala didn’t hear anything. Try again or type your reply.");
    } catch {
      if (mounted.current) setSpeechStatus("The microphone couldn’t start. You can type your reply.");
    } finally {
      if (mounted.current) setListening(false);
    }
  }

  function send() {
    const reply = draft.trim();
    if (!reply || listening) return;
    const next = replyAtMarket(turn.state, reply);
    if (next.understood) setFeedback([...feedback, { ...next.understood, reply }]);
    setTurn(next);
    setLastReply(reply);
    setDraft("");
    setSpeechStatus("");
    setShowHint(false);
  }

  function restart() {
    setTurn(MARKET_OPENING);
    setLastReply("");
    setFeedback([]);
    setRound((previous) => previous + 1);
  }

  return (
    <div className="space-y-4 rounded-3xl border-2 border-line bg-seaglass p-4 sm:p-5">
      <div aria-live="polite" className="space-y-3">
        {lastReply && !done && (
          <p
            className="ml-auto w-fit max-w-[85%] break-words rounded-2xl bg-lagoon-bright px-4 py-2 font-bold text-white"
            lang="tl"
          >
            {lastReply}
          </p>
        )}
        <TalaBubble key={turn.vendor.text} reply={turn.vendor} />
      </div>
      {done ? (
        <section aria-labelledby="market-results" className="space-y-4 rounded-3xl border-2 border-line bg-surface p-4">
          <h2 ref={resultsRef} tabIndex={-1} id="market-results" className="font-display text-2xl">
            Role-play complete
          </h2>
          <ul className="space-y-3">
            {feedback.map(({ intent, example, reply }) => (
              <li key={intent} className="rounded-2xl bg-seaglass p-3">
                <p className="font-bold">{intent}</p>
                <p className="break-words text-ink-soft">
                  You said <span lang="tl">“{reply}”</span>
                </p>
                {normalizeAnswer(reply) !== normalizeAnswer(example) && (
                  <p className="text-ink-soft">
                    Sample reply <span lang="tl">“{example}”</span>
                  </p>
                )}
              </li>
            ))}
          </ul>
          <Button type="button" onClick={restart}>
            Try again
          </Button>
        </section>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
          className="space-y-3 rounded-3xl border-2 border-line bg-surface p-4"
        >
          <label className="block space-y-1 font-bold">
            <span>Your reply in Tagalog</span>
            <input
              ref={inputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              maxLength={CHAT_LIMITS.learnerChars}
              lang="tl"
              autoComplete="off"
              disabled={listening}
              className="w-full rounded-2xl border-2 border-line px-4 py-3 outline-none focus:border-lagoon-bright"
            />
          </label>
          {speechStatus && (
            <p role="status" className="text-sm text-ink-soft">
              {speechStatus}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={listening || !draft.trim()}>
              Send
            </Button>
            {canRecord && (
              <Button type="button" variant="secondary" onClick={record} disabled={listening}>
                Speak reply
              </Button>
            )}
            {turn.vendor.hint && (
              <button
                type="button"
                aria-expanded={showHint}
                onClick={() => setShowHint(!showHint)}
                className="ml-auto font-bold text-lagoon underline"
              >
                {showHint ? "Hide hint" : "Show hint"}
              </button>
            )}
          </div>
          {showHint && (
            <p lang="tl" className="font-bold text-ink-soft">
              {turn.vendor.hint}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
