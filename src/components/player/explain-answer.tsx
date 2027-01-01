"use client";
/**
 * The "Explain" disclosure on the feedback sheet. Pressing it asks `/api/explain` why the answer just
 * graded was right or wrong (by the Check press's request id, so the server can verify it was graded),
 * then shows the lazily loaded `ExplanationPanel` under it. A route handler rather than a server action:
 * server actions run one at a time, so a slow explanation would hold up the next Check.
 *
 * The wrapper carries `data-explain`, which tells the player's Enter handler to leave Enter on the
 * button and the panel's links alone. It sits beside the sheet's verdict (its live region), not inside
 * it, and announces only its own text through a polite live region of its own.
 */
import dynamic from "next/dynamic";
import { useEffect, useId, useRef, useState } from "react";
import type { Explanation } from "@/lib/explain/types";
import { Button } from "@/components/ui";

const ExplanationPanel = dynamic(() => import("./explanation-panel"), {
  loading: () => <p className="text-ink">Explaining…</p>,
});

export type ExplainTarget = { attemptId: string; exerciseId: string; requestId: string };

type State =
  | { kind: "closed" }
  | { kind: "loading" }
  | { kind: "open"; explanation: Explanation }
  | { kind: "error"; message: string };

const FALLBACK_ERROR = "Couldn't explain that just now. Try again in a moment.";

export function ExplainAnswer({
  target,
  shownNote,
  label,
}: {
  target: ExplainTarget;
  shownNote: string | null;
  /** The button's accessible name when several Explain buttons share a screen; it starts with "Explain". */
  label?: string;
}) {
  const panelId = useId();
  const [state, setState] = useState<State>({ kind: "closed" });
  const cache = useRef<Explanation | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);

  async function load() {
    const controller = new AbortController();
    inFlight.current = controller;
    setState({ kind: "loading" });
    try {
      const res = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(target),
        signal: controller.signal,
      });
      const body = (await res.json().catch(() => null)) as { explanation?: Explanation; error?: string } | null;
      if (res.ok && body?.explanation) {
        cache.current = body.explanation;
        setState({ kind: "open", explanation: body.explanation });
      } else setState({ kind: "error", message: body?.error ?? FALLBACK_ERROR });
    } catch {
      if (!controller.signal.aborted) setState({ kind: "error", message: FALLBACK_ERROR });
    }
  }

  function toggle() {
    if (state.kind === "loading") return;
    if (state.kind === "open") setState({ kind: "closed" });
    else if (cache.current) setState({ kind: "open", explanation: cache.current });
    else void load();
  }

  const expanded = state.kind !== "closed";
  return (
    <div data-explain className="mt-3 space-y-3">
      {/* The label stays "Explain"; aria-expanded alone says whether it is open. */}
      <Button
        variant="secondary"
        onClick={toggle}
        aria-label={label}
        aria-expanded={expanded}
        aria-controls={panelId}
        className="px-4 py-2"
      >
        Explain
      </Button>
      {/* Always mounted, so a screen reader politely announces the text when it arrives. */}
      <div id={panelId} aria-live="polite">
        {expanded && (
          <div
            role="region"
            aria-label="Explanation"
            tabIndex={0}
            className="max-h-[40dvh] overflow-y-auto rounded-2xl bg-surface p-4"
          >
            {state.kind === "loading" && <p className="text-ink">Explaining…</p>}
            {state.kind === "error" && <p className="font-bold text-gumamela-fg">{state.message}</p>}
            {state.kind === "open" && (
              <ExplanationPanel
                explanation={state.explanation}
                hideSummary={shownNote !== null && shownNote === state.explanation.summary}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
