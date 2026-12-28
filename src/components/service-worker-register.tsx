"use client";
/**
 * Registers the offline service worker (`public/sw.js`). Production builds only: in development a worker
 * would serve stale files and hide the effect of edits. Renders nothing.
 */
import { useEffect } from "react";

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    // Registration failing (private mode, blocked storage) only costs the offline page; nothing else depends on it.
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
  }, []);
  return null;
}
