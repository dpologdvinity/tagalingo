import type { NextConfig } from "next";
import { TOKEN_PAGES, securityHeaders, tokenPageHeaders } from "./src/lib/security-headers";

/**
 * Every Tagalingo screen is per-learner and read fresh from Postgres, so the Cache Components
 * model is left off: pages render dynamically and server actions revalidate the paths they change.
 */
/** One id per build: names the build output and versions the service worker, so a deploy replaces the old worker's caches. */
const BUILD_ID = process.env.APP_VERSION || process.env.VERCEL_GIT_COMMIT_SHA || `local-${Date.now()}`;

const nextConfig: NextConfig = {
  generateBuildId: () => BUILD_ID,
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },
  // Self-contained server bundle for the Docker image (set by the Dockerfile; plain `next start` stays the default).
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  typedRoutes: true,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders(process.env.NODE_ENV === "production") },
      // Later rules override earlier ones for the same header, so these pages send `no-referrer`.
      ...TOKEN_PAGES.map((source) => ({ source, headers: tokenPageHeaders() })),
      // The worker must be re-checked on every visit so a fix reaches installed copies quickly.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, max-age=0" }] },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
