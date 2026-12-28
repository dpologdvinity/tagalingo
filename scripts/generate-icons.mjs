/**
 * Renders the install icons from public/icon.svg with sharp (already installed as a dependency of next):
 *   public/icons/icon-192.png, icon-512.png   the mascot on a transparent background
 *   public/icons/maskable-512.png             the mascot at 60% size on a lagoon square, so any OS mask keeps it
 *   public/apple-touch-icon.png               180px, on lagoon (iOS rounds the corners itself and paints transparency black)
 * Run `npm run icons` after changing icon.svg and commit the PNGs.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const svg = path.join(root, "public/icon.svg");
const LAGOON = "#0b6e75";

/** The mascot scaled to `inner` px, centred on a `size` px square filled with `background`. */
async function padded(size, inner, background, out) {
  const mascot = await sharp(svg, { density: 600 }).resize(inner, inner).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: mascot, gravity: "centre" }])
    .png()
    .toFile(out);
}

await mkdir(path.join(root, "public/icons"), { recursive: true });
for (const size of [192, 512]) {
  await sharp(svg, { density: 600 })
    .resize(size, size)
    .png()
    .toFile(path.join(root, `public/icons/icon-${size}.png`));
}
await padded(512, 307, LAGOON, path.join(root, "public/icons/maskable-512.png"));
await padded(180, 140, LAGOON, path.join(root, "public/apple-touch-icon.png"));
