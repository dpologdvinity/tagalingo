/**
 * The dark palette is written out twice in globals.css (explicit choice, and "follow the device"). If the two
 * ever drift, the two ways of getting a dark page would look different, so this pins them equal. It also checks
 * every dark text colour against its dark backgrounds, so a palette edit can't quietly lose contrast.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./color";

const css = fs.readFileSync(path.join(__dirname, "../app/globals.css"), "utf8");

/** `--name: value` declarations inside the first block that opens with `selector {`. */
function declarations(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} block`).toBeGreaterThan(-1);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const explicit = declarations(':root[data-theme="dark"]');
const followsDevice = declarations(":root:not([data-theme])");
const light = declarations("@theme");

describe("dark palette", () => {
  it("is identical for an explicit choice and for following the device", () => {
    expect(followsDevice).toEqual(explicit);
  });

  const token = (name: string) => explicit[`--color-${name}`] ?? light[`--color-${name}`];

  it.each([
    ["ink", "seaglass"],
    ["ink", "surface"],
    ["ink-soft", "seaglass"],
    ["ink-soft", "surface"],
    ["lagoon-fg", "seaglass"],
    ["lagoon-fg", "surface"],
    ["lagoon-fg", "lagoon-soft"],
    ["gumamela-fg", "surface"],
    ["gumamela-fg", "gumamela-soft"],
    ["gumamela-fg", "seaglass"],
    ["mango-fg", "surface"],
    ["mango-fg", "mango-soft"],
    ["ink-on-fill", "mango"],
    ["ink-on-fill", "podium-silver"],
    ["ink-on-fill", "podium-bronze"],
  ])("%s text reaches 4.5:1 on %s", (fg, bg) => {
    expect(contrastRatio(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["lagoon-bright", "lagoon", "gumamela", "mango-deep"])("white text on the %s fill reaches 4.5:1", (fill) => {
    expect(contrastRatio("#ffffff", token(fill))).toBeGreaterThanOrEqual(4.5);
  });
});
