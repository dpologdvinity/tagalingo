"use client";
/**
 * The body of "Explain my answer" on the feedback sheet: what differs, the grammar pattern (with a
 * link to its card on /grammar, opened in a new tab so the lesson keeps its place) and one more
 * example. Loaded lazily by `ExplainAnswer`, so lessons don't carry it until someone asks.
 */
import Link from "next/link";
import type { Explanation } from "@/lib/explain/types";

export default function ExplanationPanel({
  explanation: { summary, details, patterns, example, source },
  hideSummary,
}: {
  explanation: Explanation;
  /** The sheet already shows this sentence (grading's note), so don't repeat it. */
  hideSummary: boolean;
}) {
  return (
    <div className="space-y-3 text-ink">
      {!hideSummary && <p>{summary}</p>}
      {details.length > 0 && (
        <ul className="list-disc space-y-1 pl-5">
          {details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
      {patterns.map((p) => (
        <div key={p.slug}>
          <p className="font-bold">{p.title}</p>
          <p>{p.rule}</p>
          <Link
            href={`/grammar#${p.slug}`}
            target="_blank"
            rel="noopener"
            className="font-bold text-ink underline underline-offset-2"
          >
            See the {p.title} card<span className="sr-only"> (opens in a new tab)</span>
          </Link>
        </div>
      ))}
      {example && (
        <p>
          <span className="font-bold">Another example: </span>
          <span lang="tl">{example.tl}</span> ({example.en})
        </p>
      )}
      {source === "claude" && <p className="text-sm">Written by Claude from the course’s own notes.</p>}
    </div>
  );
}
