"use client";
/**
 * "Copy your profile link": builds the absolute URL in the browser from a site-relative path, copies it and
 * says so in a polite live region. Where the clipboard is unavailable the full link is shown to copy by hand.
 */
import { useState } from "react";
import { Button } from "@/components/ui";

export function CopyLink({ path }: { path: string }) {
  const [status, setStatus] = useState<{ url: string; copied: boolean } | null>(null);

  async function copy() {
    const url = new URL(path, window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(url);
      setStatus({ url, copied: true });
    } catch {
      setStatus({ url, copied: false });
    }
  }

  return (
    <div className="space-y-2">
      <Button type="button" variant="secondary" onClick={copy}>
        Copy link
      </Button>
      <p role="status" className="break-all text-sm font-bold text-lagoon-fg">
        {status?.copied && "Link copied."}
        {status && !status.copied && `Copy this link: ${status.url}`}
      </p>
    </div>
  );
}
