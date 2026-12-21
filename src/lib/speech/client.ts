"use client";
/**
 * Browser-side speech helpers.
 *
 * speakTagalog(): server audio (/api/tts) when a provider is configured, otherwise the
 * browser's own Filipino/Tagalog voice, otherwise "unavailable" (callers then show the text).
 * useSpeechRecognition(): Web Speech API recognition in fil-PH, where the browser supports it.
 */
import { useCallback, useRef, useSyncExternalStore } from "react";

export type SpeakResult = "played" | "unavailable";
type PlaybackOptions = { slow?: boolean; waitForEnd?: AbortSignal };

/** null = not checked yet; false = the server answered 501/401, so don't ask again this session. */
let serverAudio: boolean | null = null;
const audioUrls = new Map<string, string>();

function tagalogVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  return voices.find((v) => /^(fil|tl)([-_]|$)/i.test(v.lang)) ?? null;
}

/** Voices load asynchronously in some browsers; wait briefly for them. */
function waitForVoices(ms = 1200): Promise<void> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return Promise.resolve();
  if (window.speechSynthesis.getVoices().length > 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => resolve();
    window.speechSynthesis.addEventListener("voiceschanged", done, { once: true });
    setTimeout(done, ms);
  });
}

function playToEnd(
  player: EventTarget,
  endEvent: "end" | "ended",
  start: () => void | Promise<void>,
  stop: () => void,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false);
    const finish = (played: boolean) => {
      player.removeEventListener(endEvent, ended);
      player.removeEventListener("error", failed);
      signal.removeEventListener("abort", aborted);
      resolve(played);
    };
    const ended = () => finish(true);
    const failed = () => finish(false);
    const aborted = () => {
      finish(false);
      stop();
    };
    player.addEventListener(endEvent, ended);
    player.addEventListener("error", failed);
    signal.addEventListener("abort", aborted, { once: true });
    try {
      void Promise.resolve(start()).catch(failed);
    } catch {
      failed();
    }
  });
}

async function playServerAudio(text: string, { slow, waitForEnd }: PlaybackOptions): Promise<boolean> {
  if (serverAudio === false) return false;
  try {
    let url = audioUrls.get(text);
    if (!url) {
      const res = await fetch(`/api/tts?text=${encodeURIComponent(text)}`, { signal: waitForEnd });
      if (res.status === 501 || res.status === 401) {
        serverAudio = false;
        return false;
      }
      if (!res.ok) return false;
      url = URL.createObjectURL(await res.blob());
      audioUrls.set(text, url);
    }
    serverAudio = true;
    const audio = new Audio(url);
    audio.playbackRate = slow ? 0.7 : 1;
    if (waitForEnd)
      return await playToEnd(
        audio,
        "ended",
        () => audio.play(),
        () => audio.pause(),
        waitForEnd,
      );
    await audio.play();
    return true;
  } catch {
    return false;
  }
}

/** With waitForEnd, resolve after the clip ends and stop playback if that signal is aborted. */
export async function speakTagalog(
  text: string,
  { slow = false, waitForEnd }: PlaybackOptions = {},
): Promise<SpeakResult> {
  if (waitForEnd?.aborted) return "unavailable";
  if (await playServerAudio(text, { slow, waitForEnd })) return "played";
  if (waitForEnd?.aborted) return "unavailable";
  await waitForVoices();
  const voice = tagalogVoice();
  if (!voice || waitForEnd?.aborted) return "unavailable";
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = slow ? 0.65 : 0.9;
  const start = () => window.speechSynthesis.speak(utterance);
  if (waitForEnd) {
    const played = await playToEnd(utterance, "end", start, () => window.speechSynthesis.cancel(), waitForEnd);
    return played ? "played" : "unavailable";
  }
  start();
  return "played";
}

/* ---------- speech recognition ---------- */

type RecognitionResultList = ArrayLike<ArrayLike<{ transcript: string }>>;
type Recognition = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: RecognitionResultList }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
};
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const noop = () => () => {};

/** Whether this browser can recognise speech (false during server rendering). */
export function useRecognitionSupported(): boolean {
  return useSyncExternalStore(
    noop,
    () => recognitionCtor() !== null,
    () => false,
  );
}

/** Listen once in Filipino. The transcript is empty if nothing was heard. */
export function startTagalogRecognition() {
  const Ctor = recognitionCtor();
  if (!Ctor) throw new Error("unsupported");
  const rec = new Ctor();
  const transcript = new Promise<string>((resolve, reject) => {
    rec.lang = "fil-PH";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let heard = "";
    rec.onresult = (event) => {
      heard = Array.from(event.results)
        .map((results) => results[0]?.transcript ?? "")
        .join(" ")
        .trim();
    };
    rec.onerror = (event) => (event.error === "no-speech" ? resolve("") : reject(new Error(event.error)));
    rec.onend = () => resolve(heard);
    rec.start();
  });
  return { transcript, stop: () => rec.stop() };
}

export function useSpeechRecognition() {
  const active = useRef<ReturnType<typeof startTagalogRecognition> | null>(null);
  const listen = useCallback(async () => {
    const recording = startTagalogRecognition();
    active.current = recording;
    try {
      return await recording.transcript;
    } finally {
      if (active.current === recording) active.current = null;
    }
  }, []);
  const stop = useCallback(() => {
    const recording = active.current;
    active.current = null;
    recording?.stop();
  }, []);
  return { listen, stop };
}
