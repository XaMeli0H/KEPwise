// Minimal app-shell service worker.
// Intercepts ONLY navigations (network-first → cached /offline fallback).
// Does not touch /_next/* or data requests — safe for dev HMR.
// Push чата фирмы (203): обработчики `push` и `notificationclick` — внизу.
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
      // Navigation preload (10.10): запрос страницы уходит в сеть параллельно с
      // пробуждением этого воркера, а не после него. Без него каждое открытие
      // приложения сначала ждало запуска воркера (на ПК с push чата — у всех).
      // Safari — с 15.4; где нет, путь прежний.
      .then(() => self.registration.navigationPreload && self.registration.navigationPreload.enable())
      .catch(() => {})
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    (async () => {
      try {
        const preloaded = await event.preloadResponse;
        if (preloaded) return preloaded;
        return await fetch(event.request);
      } catch {
        return (await caches.match("/offline")) || Response.error();
      }
    })(),
  );
});

// ── Push чата фирмы (203) ──────────────────────────────────────────────────
// Только свой путь: «//host» и «/\\host» браузер понял бы как чужой сайт.
function sameOriginPath(raw) {
  return typeof raw === "string" && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\") ? raw : "/chat";
}

// Сервер (src/lib/chat/notify-server.ts) шлёт JSON { title, body, tag, url,
// companyId }: «KEPwise · фирма» и «Имя: первые 40 знаков…». `tag` = фирма —
// новое уведомление заменяет прежнее, а не копится стопкой.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === "string" && data.title ? data.title : "KEPwise";
  const url = sameOriginPath(data.url);
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === "string" ? data.body : "",
      tag: typeof data.tag === "string" && data.tag ? data.tag : "chat",
      renotify: true,
      icon: "/icons/pwa-192.png",
      badge: "/icons/pwa-192.png",
      data: { url, companyId: typeof data.companyId === "string" ? data.companyId : null },
    }),
  );
});

// Тап по уведомлению: открыть чат ТОЙ фирмы, от которой оно пришло. Ссылка
// несёт `?company=<id>` — у человека в двух фирмах страница чата сама
// переключит фирму и скажет «Ты в фирме B» (спек Р6). Уже открытое окно
// KEPwise — фокус и переход, иначе новое окно.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = event.notification.data && event.notification.data.url;
  const target = new URL(sameOriginPath(raw), self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        // navigate() недоступен у окна, которое не под этим SW, — тогда новое окно.
        return client
          .focus()
          .then((c) => c.navigate(target))
          .catch(() => self.clients.openWindow(target));
      }
      return self.clients.openWindow(target);
    }),
  );
});
