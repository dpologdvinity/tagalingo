/*
 * Tagalingo service worker: an offline fallback and daily-reminder notifications, nothing more.
 *
 *  - Versioned per build: the page registers /sw.js?v=<build id>, so every deploy is a new worker URL. The new worker
 *    installs, takes over at once, and deletes every cache that isn't its own, so nothing piles up across deploys.
 *  - Install: keep the /offline page, the scripts and styles it links, and the fonts those styles use, so the
 *    fallback renders fully styled even on the very first offline visit.
 *  - Navigations (opening or reloading a page): always go to the network. Only when that fails (no connection)
 *    is the cached /offline page shown. A page is never served from the cache while online, so a learner
 *    always sees their live progress. /api/* navigations (the data download) are left alone.
 *  - Build files under /_next/static/ are fingerprinted and never change, so they are cached after first use.
 *  - Everything else (API routes, sign-in, server actions, lesson answers, text-to-speech) is not touched:
 *    the worker only handles same-origin GET requests, and only for the two cases above.
 *  - Push: a daily reminder from the server (`lib/reminders/run.ts`) arrives as JSON { title, body, url, tag } and
 *    is shown as a notification. Nothing from it is stored. Clicking it focuses a Tagalingo window already on the
 *    path or in a lesson, else brings an open one to the reminder's page (/learn), else opens one. Only same-origin
 *    paths are followed.
 */
const VERSION = new URL(self.location.href).searchParams.get("v") || "dev";
const CACHE = `tagalingo-${VERSION}`;
const OFFLINE_URL = "/offline";

/** `/_next/static/...` URLs found in `text` that match `pattern` (a regex with one capture group for the URL). */
const staticUrls = (text, pattern) => [...text.matchAll(pattern)].map((m) => m[1]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Without cookies, so the cached page is the signed-out render (follows the device's theme).
      const page = await fetch(new Request(OFFLINE_URL, { credentials: "omit" }));
      if (!page.ok) throw new Error(`offline page answered ${page.status}`);
      await cache.put(OFFLINE_URL, page.clone());
      const html = await page.text();
      const assets = new Set(staticUrls(html, /(?:href|src)="(\/_next\/static\/[^"]+\.(?:css|js))"/g));
      // Fonts are named inside the stylesheets.
      for (const css of [...assets].filter((u) => u.endsWith(".css"))) {
        const res = await fetch(css);
        if (!res.ok) continue;
        await cache.put(css, res.clone());
        for (const font of staticUrls(await res.text(), /url\((\/_next\/static\/[^)]+)\)/g)) assets.add(font);
      }
      // Best effort: a missing script must not stop the worker installing.
      await Promise.allSettled([...assets, "/icon.svg"].map((u) => cache.add(u)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => (await caches.match(OFFLINE_URL)) ?? Response.error()));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      })(),
    );
  }
});

/**
 * A same-origin path from a push payload, or /learn: a payload must never send the learner to another site. The
 * value is resolved the way the browser will resolve it (which reads `/\host` as `//host`) and kept only if it
 * stays on this origin.
 */
const reminderPath = (value) => {
  if (typeof value !== "string" || !value.startsWith("/")) return "/learn";
  try {
    const url = new URL(value, self.location.origin);
    return url.origin === self.location.origin ? url.pathname + url.search : "/learn";
  } catch {
    return "/learn";
  }
};

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Not JSON: fall back to the generic reminder below rather than dropping it (browsers penalise silent pushes).
  }
  const title = typeof data.title === "string" && data.title ? data.title : "Tagalingo";
  const body = typeof data.body === "string" && data.body ? data.body : "Time for a Tagalog lesson.";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icons/icon-192.png",
      // One reminder at a time: a newer one replaces an unread one instead of stacking.
      tag: typeof data.tag === "string" && data.tag ? data.tag : "daily-reminder",
      data: { url: reminderPath(data.url) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(reminderPath(event.notification.data?.url), self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const ours = windows.filter((client) => new URL(client.url).origin === self.location.origin);
      // A window already on the path or in a lesson is only focused: navigating would throw away a lesson in progress.
      const learning = ours.find((client) => /^\/(learn|lesson|practice)(\/|$)/.test(new URL(client.url).pathname));
      if (learning) {
        await learning.focus();
        return;
      }
      const open = ours[0];
      if (open) {
        try {
          // Focus first (permission to focus from a click is short-lived), then go to the reminder's page.
          // navigate() only works on a window this worker controls; otherwise open a fresh one below.
          await open.focus();
          await open.navigate(target);
          return;
        } catch {
          // Fall through.
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
