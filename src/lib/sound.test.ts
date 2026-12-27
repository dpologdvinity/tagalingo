import { describe, expect, it } from "vitest";
import { SOUNDS, soundLength, type SoundName } from "./sound";

const names = Object.keys(SOUNDS) as SoundName[];

describe("sounds", () => {
  it("defines every sound as audible, in-range tones", () => {
    expect(names.sort()).toEqual(["claim", "complete", "correct", "unlock", "wrong"]);
    for (const name of names) {
      expect(SOUNDS[name].length).toBeGreaterThan(0);
      for (const t of SOUNDS[name]) {
        expect(t.freq).toBeGreaterThan(80);
        expect(t.freq).toBeLessThan(4000);
        expect(t.at).toBeGreaterThanOrEqual(0);
        expect(t.dur).toBeGreaterThan(0);
        // Quiet by design: nothing above a fifth of full scale.
        expect(t.gain).toBeGreaterThan(0);
        expect(t.gain).toBeLessThanOrEqual(0.2);
      }
    }
  });

  it("keeps feedback sounds short and the fanfare under two seconds", () => {
    expect(soundLength("correct")).toBeLessThan(0.5);
    expect(soundLength("wrong")).toBeLessThan(0.5);
    for (const name of names) expect(soundLength(name)).toBeLessThan(2);
    expect(soundLength("complete")).toBeGreaterThan(soundLength("correct"));
  });
});
