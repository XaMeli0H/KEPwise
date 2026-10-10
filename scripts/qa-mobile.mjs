// scripts/qa-mobile.mjs — скорость KEPwise глазами iPhone в мобильной сети.
//
// Запуск: npm run qa:mobile                      (прод, демо-вход «Demo ansehen»)
//         BASE=http://localhost:3100 npm run qa:mobile
//         NET=wifi npm run qa:mobile             (без сетевого тормоза)
//
// Меряет то, что чувствует человек в приложении:
// 1. холодный старт /fleet — TTFB, первый кадр (FCP), главный кадр (LCP), сколько
//    скачано JS;
// 2. переходы по нижнему меню и разделам — от тапа до готового экрана (URL
//    сменился, скелетон ушёл, сеть стихла). Так ходит приложение: мягкие переходы
//    Next, а не полная перезагрузка страницы.
//
// Сеть по умолчанию — «4G в машине»: RTT 150 мс, 1,6 Мбит/с вниз, CPU ×4
// (профиль «Slow 4G» Lighthouse — средний телефон, не флагман).
// Ориентир «летает»: переход ≤ 1000 мс, холодный старт LCP ≤ 2500 мс.
import { chromium, devices } from "playwright";

const BASE = process.env.BASE ?? "https://kepwise.de";
const NET = process.env.NET ?? "4g";
const ROUTES = ["/employees", "/fleet", "/fuel", "/workshop", "/tools", "/chat", "/reminders", "/scheduling", "/worktime", "/daily/tours"];

const br = await chromium.launch();
const ctx = await br.newContext({ ...devices["iPhone 15 Pro"], locale: "ru-RU" });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
if (NET !== "wifi") {
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
}

// Демо-вход: та же кнопка, что у посетителя сайта.
await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /Demo ansehen|Демо|Demo/ }).first().click();
await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });

// 1. Холодный старт: чистый кэш, как первый запуск приложения.
await cdp.send("Network.clearBrowserCache");
await page.addInitScript(() => {
  window.__lcp = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
});
await page.goto(`${BASE}/fleet`, { waitUntil: "networkidle", timeout: 120_000 });
const cold = await page.evaluate(() => {
  const nav = performance.getEntriesByType("navigation")[0];
  const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
  const js = performance.getEntriesByType("resource").filter((r) => r.initiatorType === "script" || r.name.endsWith(".js"));
  return {
    ttfb: Math.round(nav.responseStart - nav.requestStart),
    fcp: Math.round(fcp),
    lcp: Math.round(window.__lcp),
    jsKB: Math.round(js.reduce((s, r) => s + (r.transferSize || 0), 0) / 1024),
    jsFiles: js.length,
  };
});
console.log(`\nХолодный старт /fleet (${NET}):`, cold);

// 2. Мягкие переходы: тап по ссылке внутри приложения, как пальцем.
async function softNav(path) {
  const t0 = Date.now();
  const ok = await page.evaluate((href) => {
    const a = document.querySelector(`a[href="${href}"]`);
    if (!a) return false;
    a.click();
    return true;
  }, path);
  if (!ok) await page.evaluate((href) => window.next?.router?.push(href), path);
  await page.waitForURL((u) => u.pathname === path, { timeout: 60_000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {});
  await page.waitForFunction(() => !document.querySelector(".shimmer"), null, { timeout: 30_000 }).catch(() => {});
  return { ms: Date.now() - t0, via: ok ? "ссылка" : "router" };
}

const rows = [];
for (const r of ROUTES) {
  const first = await softNav(r);
  await softNav("/tools").catch(() => {});
  const again = await softNav(r);
  rows.push({ раздел: r, "первый, мс": first.ms, "повторно, мс": again.ms, как: first.via, "≤1000": first.ms <= 1000 ? "да" : "НЕТ" });
}
console.table(rows);
const slow = rows.filter((r) => r["первый, мс"] > 1000).length;
console.log(`Переходов медленнее 1 с: ${slow} из ${rows.length}`);
await br.close();
