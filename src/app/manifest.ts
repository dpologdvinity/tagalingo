/**
 * Web app manifest, served at /manifest.webmanifest. Makes Tagalingo installable: it opens on the learner's
 * path in its own window. Colours mirror the light tokens in globals.css (the manifest cannot follow dark mode).
 * The icons are generated from public/icon.svg by `npm run icons`.
 */
import type { MetadataRoute } from "next";
import { THEME_COLORS } from "@/lib/theme";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Tagalingo",
    short_name: "Tagalingo",
    description: "Short, playful Tagalog lessons for English speakers.",
    id: "/",
    start_url: "/learn",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: THEME_COLORS.light,
    theme_color: "#0b6e75",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
