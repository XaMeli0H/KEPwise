// scripts/qa-load.mjs — TTFB под N параллельными сессиями одного аккаунта
// против одной сессии.
//
// 12.09: 5+ человек у клиента под одним логином — TTFB ×10 (1,1 с медиана,
// 2,8 с максимум). Причины: два вызова GoTrue в middleware на каждый из ~12
// запросов страницы, RLS-функции на каждую строку, движок напоминаний с полной
// историей заправок в оболочке. Этот сторож ловит возврат любой из них.
//
// Логин один через Playwright (ради куки), дальше чистый fetch: браузер здесь
// не нужен, а шесть Chromium на одном Mac сами съели бы CPU и смазали замер.
// Зато префетчи вкладок эмулируем как браузер: после каждой страницы летят
// RSC-запросы к остальным вкладкам и колокольчику (`RSC: 1`,
// `Next-Router-Prefetch: 1`) — именно они умножали вызовы GoTrue до 12.09,
// и без них сторож не увидел бы того, что видел клиент.
// Пороги абсолютные: отношение N/1 при быстрой базе — это обычная очередь
// воркеров без пауз, а вот p50 выше 300 мс на локальном стенде — ступень.
// Запуск против прод-сборки на :3100 (docs/QA.md, шаг 3): npm run qa:load
// Переменные: BASE, N (6), ROUNDS (3), EMAIL, MAX_P50 (300 мс), MAX_P90 (600 мс).
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:3100";
const N = Number(process.env.N ?? 6);
const ROUNDS = Number(process.env.ROUNDS ?? 3);
const MAX_P50 = Number(process.env.MAX_P50 ?? 300);
const MAX_P90 = Number(process.env.MAX_P90 ?? 600);
const ROUTES = ["/employees", "/fleet", "/reminders", "/cards", "/workshop/stock", "/tools"];
// Вкладки нижней навигации + колокольчик — то, что браузер префетчит на каждой странице.
const NAV = ["/employees", "/fleet", "/cards", "/workshop", "/tools", "/reminders"];

async function loginCookie() {
  const br = await chromium.launch();
  const page = await (await br.newContext()).newPage();
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.locator('input[type="email"]').fill(process.env.EMAIL ?? "eval@kepwise.local");
  await page.locator('input[type="password"]').fill("kepwise-demo");
  const consent = page.locator('input[type="checkbox"]').first();
  if (await consent.count()) {
    try {
      await consent.check({ timeout: 1500 });
    } catch {
      /* галочки может не быть */
    }
  }
  await page.getByRole("button", { name: /Войти|Anmelden|Sign in/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });
  const cookie = (await page.context().cookies()).map((k) => `${k.name}=${k.value}`).join("; ");
  await br.close();
  return cookie;
}

const pct = (arr, p) => {
  const s = [...arr].sort((x, y) => x - y);
  return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]);
};

async function run(cookie, n) {
  const worker = async () => {
    const out = [];
    for (let r = 0; r < ROUNDS; r++) {
      for (const u of ROUTES) {
        const t0 = performance.now();
        const res = await fetch(`${BASE}${u}`, { headers: { cookie }, redirect: "manual" });
        const ttfb = performance.now() - t0;
        await res.text();
        out.push({ u, status: res.status, ttfb });
        // Префетчи как у браузера: параллельно, ответ не ждём по содержимому.
        await Promise.all(
          NAV.filter((p) => p !== u).map((p) =>
            fetch(`${BASE}${p}?_rsc=qa`, {
              headers: { cookie, RSC: "1", "Next-Router-Prefetch": "1" },
              redirect: "manual",
            }).then((r) => r.arrayBuffer()),
          ),
        );
      }
    }
    return out;
  };
  const all = (await Promise.all(Array.from({ length: n }, worker))).flat();
  const bad = all.filter((s) => s.status !== 200);
  if (bad.length) {
    console.error(`qa:load: не-200 ответов ${bad.length} (${[...new Set(bad.map((b) => b.status))].join(", ")}) — под нагрузкой сессия или страница ломается`);
    process.exit(1);
  }
  const by = {};
  for (const s of all) (by[s.u] ??= []).push(s.ttfb);
  return Object.fromEntries(Object.entries(by).map(([u, t]) => [u, { p50: pct(t, 0.5), p90: pct(t, 0.9) }]));
}

const cookie = await loginCookie();
const one = await run(cookie, 1);
const many = await run(cookie, N);
let fail = false;
console.table(
  ROUTES.map((u) => {
    const ratio = +(many[u].p50 / one[u].p50).toFixed(2);
    const ok = many[u].p50 <= MAX_P50 && many[u].p90 <= MAX_P90;
    if (!ok) fail = true;
    return { route: u, p50_1: one[u].p50, [`p50_${N}`]: many[u].p50, [`p90_${N}`]: many[u].p90, ratio, ok: ok ? "ok" : "FAIL" };
  }),
);
if (fail) {
  console.error(
    `qa:load: под ${N} сессиями p50 > ${MAX_P50} мс или p90 > ${MAX_P90} мс — в оболочку или страницу вернулась дорогая ступень (правило «волнами, не ступенями», docs/QA.md)`,
  );
  process.exit(1);
}
