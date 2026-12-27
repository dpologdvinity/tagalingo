"use client";
/**
 * Last-resort error boundary: replaces the root layout, so it brings its own document and inline
 * styles (the layout's CSS and fonts may not have loaded). Colours match the design tokens and pass
 * 4.5:1 (ink #17233b on #eef5f4; white on #0b6e75). Shows only the digest, never the message.
 */
import { useEffect } from "react";

export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#eef5f4",
          color: "#17233b",
          fontFamily: "system-ui, sans-serif",
          textAlign: "center",
        }}
      >
        <main style={{ maxWidth: 420, padding: 20 }}>
          <title>Something went wrong | Tagalingo</title>
          <h1 style={{ fontSize: 32, margin: "0 0 8px" }}>May nangyaring mali.</h1>
          <p style={{ fontSize: 18, margin: "0 0 24px" }}>
            Something went wrong on our side. Your progress is safe. Try again, or head back home.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{
              background: "#0b6e75",
              color: "#fff",
              border: 0,
              borderRadius: 16,
              padding: "12px 20px",
              fontSize: 16,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Try again
          </button>{" "}
          {/* A full page load: after a global error the router state can't be trusted. */}
          <button
            type="button"
            onClick={() => window.location.assign(new URL("/", window.location.origin).toString())}
            style={{
              background: "none",
              border: 0,
              color: "#0b6e75",
              fontSize: 16,
              fontWeight: 700,
              marginLeft: 12,
              padding: "12px 4px",
              textDecoration: "underline",
              cursor: "pointer",
            }}
          >
            Back home
          </button>
          {error.digest && <p style={{ fontSize: 14, marginTop: 24 }}>Reference: {error.digest}</p>}
        </main>
      </body>
    </html>
  );
}
