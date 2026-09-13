// Minimal app-shell service worker.
// Intercepts ONLY navigations (network-first → cached /offline fallback).
// Does not touch /_next/* or data requests — safe for dev HMR; no push (deferred to T8).
const CACHE = "kepwise-shell-v2"; // v2: новые иконки поставки 13.09, старый кэш со старым значком сбрасывается
const SHELL = ["/offline", "/icons/pwa-192.png", "/icons/pwa-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match("/offline")),
  );
});
