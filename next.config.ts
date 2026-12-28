import type { NextConfig } from "next";
import { securityHeaders } from "./src/lib/security-headers";

/**
 * Every Tagalingo screen is per-learner and read fresh from Postgres, so the Cache Components
 * model is left off: pages render dynamically and server actions revalidate the paths they change.
 */
const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image (set by the Dockerfile; plain `next start` stays the default).
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  typedRoutes: true,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders(process.env.NODE_ENV === "production") },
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
