/*
 * Riverside Coffee service worker. Deliberately small and cautious.
 *
 * It ONLY does two things:
 *   1. Keeps the app's own images, icons and static files so the app opens faster.
 *   2. Shows a friendly "You're offline" page when a page can't be loaded.
 *
 * It NEVER stores orders, tables, sales, sign-in or any other live data: anything that is not a plain GET of a static file
 * goes straight to the network untouched. Showing a stale table or order to a waiter would be worse than showing nothing.
 */
const VERSION = "riversidecoffee-sw-v1";
const STATIC_CACHE = `${VERSION}-static`;
const MEDIA_CACHE = `${VERSION}-media`;
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll([OFFLINE_URL, "/icons/icon-192.png", "/riversidecoffee-logo.svg"]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (!key.startsWith(VERSION)) await caches.delete(key); // drop old versions
      await self.clients.claim();
    })(),
  );
});

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) (await caches.open(cacheName)).put(request, response.clone());
  return response;
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return cached || (await refresh) || Response.error();
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return; // orders, payments, sign-in and every other action: untouched
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // live data: always the network, never a stored copy

  // A page: always from the network (never a stored copy). Only if the network fails do we show the offline page.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => (await caches.match(OFFLINE_URL)) || new Response("You're offline.", { status: 503, headers: { "Content-Type": "text/plain" } })),
    );
    return;
  }

  // Static files with a fixed name or a content hash can be kept as they are.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }
  // Menu photos and the logo: show the kept copy at once, refresh it quietly in the background.
  if (url.pathname.startsWith("/menu/") || url.pathname === "/riversidecoffee-logo.svg") {
    event.respondWith(staleWhileRevalidate(request, MEDIA_CACHE));
  }
  // Anything else (page data, fonts from other origins...) is not handled here.
});
