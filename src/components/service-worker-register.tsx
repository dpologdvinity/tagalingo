"use client";
/**
 * Registers the service worker (`public/sw.js`: the offline page and reminder notifications). Production builds
 * only: in development a worker would serve stale files and hide the effect of edits. Renders nothing.
 */
import { useEffect } from "react";

/** Whether this build registers the worker; reminders need it, so their settings say so in development. */
export const SERVICE_WORKER_ENABLED = process.env.NODE_ENV === "production";

/**
 * Register the worker, or get the registration back when it already is. The build id in the URL makes each deploy
 * a new worker, which replaces the old one and its caches.
 */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  const url = `/sw.js?v=${encodeURIComponent(process.env.NEXT_PUBLIC_BUILD_ID ?? "dev")}`;
  return navigator.serviceWorker.register(url, { scope: "/" });
}

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!SERVICE_WORKER_ENABLED || !("serviceWorker" in navigator)) return;
    // Registration failing (private mode, blocked storage) only costs the offline page and reminders.
    registerServiceWorker().catch(() => undefined);
  }, []);
  return null;
}
