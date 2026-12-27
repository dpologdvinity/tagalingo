"use client";
/**
 * A short confetti burst, pure CSS (no canvas or library). Pieces fall from the top of the screen once
 * and the layer removes itself. `motion-reduce:hidden` and the global reduced-motion rule mean a learner
 * who asked their OS for less motion sees nothing at all. Decorative: hidden from assistive tech and
 * never takes pointer events.
 */
import { useEffect, useState } from "react";

const PIECES = 36;
const COLORS = ["bg-mango", "bg-lagoon-bright", "bg-gumamela", "bg-lagoon", "bg-mango-deep"] as const;
/** Longest start delay and fall time a piece can get (see the style below); the layer outlives both. */
const MAX_DELAY_MS = 600;
const MAX_FALL_MS = 3200;
const LIFETIME_MS = MAX_DELAY_MS + MAX_FALL_MS + 200;

/** Pseudo-random in [0, 1) from the piece index, so server and client render the same markup. */
const spread = (i: number, salt: number): number => {
  const x = Math.sin((i + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

export function Confetti() {
  const [alive, setAlive] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setAlive(false), LIFETIME_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!alive) return null;
  return (
    <div
      aria-hidden
      data-testid="confetti"
      className="pointer-events-none fixed inset-0 z-50 overflow-hidden motion-reduce:hidden"
    >
      {Array.from({ length: PIECES }, (_, i) => (
        <span
          key={i}
          className={`absolute top-0 block animate-confetti rounded-[2px] ${COLORS[i % COLORS.length]}`}
          style={{
            left: `${Math.round(spread(i, 1) * 100)}%`,
            width: `${6 + Math.round(spread(i, 2) * 6)}px`,
            height: `${10 + Math.round(spread(i, 3) * 8)}px`,
            animationDelay: `${Math.round(spread(i, 4) * MAX_DELAY_MS)}ms`,
            animationDuration: `${MAX_FALL_MS - 1000 + Math.round(spread(i, 5) * 1000)}ms`,
            // Per-piece sideways drift and spin, read by the keyframes.
            ["--drift" as string]: `${Math.round((spread(i, 6) - 0.5) * 160)}px`,
            ["--spin" as string]: `${Math.round((spread(i, 7) - 0.5) * 900)}deg`,
          }}
        />
      ))}
    </div>
  );
}
