"use client";
/**
 * `useSound(enabled)`: plays the synthesised sounds from `lib/sound` through the Web Audio API.
 *
 * Nothing plays unless sound effects are on (the learner's setting) and the page has had a user
 * gesture: browsers refuse audio before one, and a lesson only ever starts from a tap or click. The
 * AudioContext is created on the first play, never during render, and shared by the page.
 */
import { useCallback, useEffect } from "react";
import { SOUNDS, type SoundName } from "@/lib/sound";

let shared: AudioContext | null = null;
let unlockInstalled = false;

/** The AudioContext constructor, with the prefixed name older WebKit uses. */
function contextClass(): typeof AudioContext | undefined {
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
}

/**
 * iOS Safari only lets an AudioContext start inside a real gesture, and lesson sounds play after a
 * network round trip. So the first pointer or key press creates and resumes the context; later
 * sounds reuse it. Installed once, in the capture phase, so no handler can swallow the gesture.
 */
function installUnlock(): void {
  if (unlockInstalled || typeof window === "undefined") return;
  unlockInstalled = true;
  const unlock = () => {
    const Ctx = contextClass();
    if (!Ctx) return;
    shared ??= new Ctx();
    void shared.resume().catch(() => {});
    window.removeEventListener("pointerdown", unlock, true);
    window.removeEventListener("keydown", unlock, true);
  };
  window.addEventListener("pointerdown", unlock, true);
  window.addEventListener("keydown", unlock, true);
}

/** The page's AudioContext, or null when audio is unavailable or the user has not interacted yet. */
function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  // `userActivation` is missing in older browsers; there, let the browser's own autoplay policy decide.
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return null;
  const Ctx =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  shared ??= new Ctx();
  if (shared.state === "suspended") void shared.resume().catch(() => {});
  return shared;
}

/** Schedule `name`'s tones on `ctx`, each with a short attack and a decay so notes never click. */
function schedule(ctx: AudioContext, name: SoundName): void {
  const start = ctx.currentTime + 0.01;
  for (const tone of SOUNDS[name]) {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = tone.type;
    osc.frequency.value = tone.freq;
    const from = start + tone.at;
    amp.gain.setValueAtTime(0.0001, from);
    amp.gain.exponentialRampToValueAtTime(tone.gain, from + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, from + tone.dur);
    osc.connect(amp).connect(ctx.destination);
    osc.start(from);
    osc.stop(from + tone.dur + 0.02);
  }
}

/** Returns `play(name)`, a no-op while sound effects are off. */
export function useSound(enabled: boolean): (name: SoundName) => void {
  useEffect(() => {
    if (enabled) installUnlock();
  }, [enabled]);
  return useCallback(
    (name) => {
      if (!enabled) return;
      try {
        const ctx = context();
        if (ctx) schedule(ctx, name);
      } catch {
        // Sound is a nicety: a browser that refuses audio must never break a lesson.
      }
    },
    [enabled],
  );
}
