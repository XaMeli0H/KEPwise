// scripts/qa-timing.mjs — время до первого байта по ключевым страницам.
//
// Запуск: npm run qa:timing (стенд — прод-сборка на :3100, см. docs/QA.md).
// Ориентир 12.09 на тяжёлом сиде (322 сотрудника, локальный Supabase):
// TTFB 130–180 мс на всех страницах. До правки оболочки было 355–1002 мс —
// layout ждал движок напоминаний (20 запросов) на каждой странице, а
// независимые ожидания шли по очереди. Рост TTFB выше ~250 мс — сигнал, что
// в оболочку или страницу вернулась последовательная ступень.
//
// Считаем минимум из двух тёплых заходов: первый прогревает кэш роутера.
import { chromium } from "playwright";
const BASE = process.env.BASE ?? "http://localhost:3100";
const ROUTES = ["/tools", "/settings", "/settings/profile", "/fleet", "/employees", "/reminders", "/cards/registry", "/fuel/audit", "/insurance", "/scheduling", "/workshop/stock", "/worktime"];
const br = await chromium.launch(); const page = await br.newPage({ viewport: { width: 430, height: 900 } });
await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await page.locator('input[type="email"]').fill(process.env.EMAIL ?? "eval@kepwise.local");
await page.locator('input[type="password"]').fill("kepwise-demo");
const c = page.locator('input[type="checkbox"]').first(); if (await c.count()) { try { await c.check({ timeout: 1500 }); } catch {} }
await page.getByRole("button", { name: /Войти|Anmelden|Sign in/ }).click();
await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
const emp = await page.evaluate(async () => { const r = await fetch("/employees"); const h = await r.text(); const m = h.match(/href="\/employees\/([0-9a-f-]{36})"/); return m ? m[1] : null; });
if (emp) ROUTES.push(`/employees/${emp}`);
const out = [];
for (const u of ROUTES) {
  const t = [];
  for (let i = 0; i < 3; i++) {
    await page.goto(`${BASE}${u}`, { waitUntil: "domcontentloaded" });
    const nav = await page.evaluate(() => { const e = performance.getEntriesByType("navigation")[0]; return { ttfb: e.responseStart - e.requestStart, dcl: e.domContentLoadedEventEnd - e.startTime }; });
    t.push(nav);
  }
  const warm = t.slice(1);
  out.push({ u, at: page.url().replace(BASE, ""), ttfb: Math.round(Math.min(...warm.map(x => x.ttfb))), dcl: Math.round(Math.min(...warm.map(x => x.dcl))) });
}
console.table(out);
await br.close();
