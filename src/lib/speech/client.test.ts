import { afterEach, describe, expect, it, vi } from "vitest";
import { startTagalogRecognition } from "./client";

function mockRecognition() {
  const recognition = {
    start: vi.fn(),
    stop: vi.fn(),
    onresult: vi.fn<(event: { results: { transcript: string }[][] }) => void>(),
    onerror: vi.fn<(event: { error: string }) => void>(),
    onend: vi.fn<() => void>(),
  };
  vi.stubGlobal("window", {
    webkitSpeechRecognition: class {
      constructor() {
        return recognition;
      }
    },
  });
  return recognition;
}

afterEach(() => vi.unstubAllGlobals());

describe("Tagalog speech recognition", () => {
  it("collects Filipino speech and waits for the recording to finish after stop", async () => {
    const recognition = mockRecognition();
    const { transcript, stop } = startTagalogRecognition();
    expect(recognition).toMatchObject({ lang: "fil-PH", interimResults: false, maxAlternatives: 1 });
    expect(recognition.start).toHaveBeenCalledOnce();
    stop();
    expect(recognition.stop).toHaveBeenCalledOnce();
    recognition.onresult({ results: [[{ transcript: " Magandang" }], [{ transcript: "umaga " }]] });
    recognition.onend();
    await expect(transcript).resolves.toBe("Magandang umaga");
  });

  it("returns an empty transcript when the browser hears no speech", async () => {
    const recognition = mockRecognition();
    const { transcript } = startTagalogRecognition();
    recognition.onerror({ error: "no-speech" });
    await expect(transcript).resolves.toBe("");
  });

  it("reports a microphone permission error", async () => {
    const recognition = mockRecognition();
    const { transcript } = startTagalogRecognition();
    recognition.onerror({ error: "not-allowed" });
    await expect(transcript).rejects.toThrow("not-allowed");
  });

  it("reports an unsupported browser", () => {
    vi.stubGlobal("window", {});
    expect(() => startTagalogRecognition()).toThrow("unsupported");
  });
});
