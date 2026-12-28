/*
 * Tagalingo service worker: an offline fallback, nothing more.
 *
 *  - Install: keep a copy of the /offline page and the mascot icon.
 *  - Navigations (opening or reloading a page): always go to the network. Only when that fails (no connection)
 *    is the cached /offline page shown. A page is never served from the cache while online, so a learner
 *    always sees their live progress.
 *  - Build files under /_next/static/ are fingerprinted and never change, so they are cached after first use
 *    and the app shell loads faster on a slow connection.
 *  - Everything else (API routes, sign-in, server actions, lesson answers, text-to-speech) is not touched:
 *    the worker only handles GET requests, and only for the two cases above.
 *
 * Bump CACHE when this file's behaviour changes; old caches are deleted on activate.
 */
const CACHE = "tagalingo-v1";
const OFFLINE_URL = "/offline";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Without cookies, so the cached page is the signed-out render (follows the device's theme).
      await cache.add(new Request(OFFLINE_URL, { credentials: "omit" }));
      await cache.add("/icon.svg");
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
  if (url.origin !== self.location.origin) return;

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
