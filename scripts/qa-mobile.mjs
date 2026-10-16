// scripts/qa-mobile.mjs — скорость KEPwise глазами iPhone в мобильной сети.
//
// Запуск: npm run qa:mobile                      (прод, демо-вход «Demo ansehen»)
//         HEADED=1 npm run qa:mobile             (видимое окно — первый запуск, см. ниже)
//         BASE=http://localhost:3100 npm run qa:mobile
//         NET=wifi npm run qa:mobile             (без сетевого тормоза)
//         LOGIN=почта:пароль npm run qa:mobile    (вход формой: тестовый аккаунт; локально — сид)
//         CHROME=/путь/к/chrome npm run qa:mobile (свой браузер, если версия
//                                                  Playwright не совпала со скачанной)
//
// Вход. На проде кнопку демо закрывает Cloudflare Turnstile, и headless-браузер
// он справедливо не пропускает (10.10: «Проверка…» не сменилась за 45 с). Поэтому
// первый запуск — с HEADED=1: окно настоящего Chrome, капча проходит сама (или
// человек ставит галочку), скрипт жмёт демо и сохраняет сессию в
// .qa-mobile-state.json (в .gitignore). Дальше хватает `npm run qa:mobile` —
// headless с сохранённой сессией, пока она жива. STATE=путь — другой файл.
// Локально (BASE=localhost) Turnstile выключен, вход проходит и headless.
//
// Меряет то, что чувствует человек в приложении:
// 1. холодный старт /fleet — TTFB, первый кадр (FCP), главный кадр (LCP), вес
//    HTML (в нём же данные RSC оболочки) и JS;
// 2. переходы по нижнему меню и разделам — от тапа до готового экрана (URL
//    сменился, скелетон ушёл, сеть стихла). Так ходит приложение: мягкие переходы
//    Next, а не полная перезагрузка страницы. Каждый переход раскладывается на
//    «сервер» (ожидание первого байта ответа RSC), «сеть» (докачка ответа) и
//    «браузер» (всё остальное: разбор, рендер, JS-чанки раздела) — чтобы было
//    видно, что чинить.
//
// Сеть по умолчанию — «4G в машине»: RTT 150 мс, 1,6 Мбит/с вниз, CPU ×4
// (профиль «Slow 4G» Lighthouse — средний телефон, не флагман).
// Ориентир «летает»: переход ≤ 1000 мс, холодный старт LCP ≤ 2500 мс.
import { existsSync } from "node:fs";
import { chromium, devices } from "playwright";

const BASE = process.env.BASE ?? "https://kepwise.de";
const NET = process.env.NET ?? "4g";
const HEADED = Boolean(process.env.HEADED);
const STATE = process.env.STATE ?? ".qa-mobile-state.json";
const ROUTES = ["/employees", "/fleet", "/kepgeo", "/fuel/audit", "/workshop", "/tools", "/chat", "/reminders", "/scheduling", "/worktime", "/daily/tours"];
// LOGIN=почта:пароль — вход формой вместо демо (демо закрыто капчей, а она не пускает автомат).
const LOGIN = process.env.LOGIN ?? "";

const br = await chromium.launch({
  headless: !HEADED,
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
});
const ctxOpts = { ...devices["iPhone 15 Pro"], locale: "ru-RU" };
let ctx = await br.newContext({ ...ctxOpts, ...(existsSync(STATE) ? { storageState: STATE } : {}) });
let page = await ctx.newPage();

// Вход: сохранённая сессия, иначе демо-кнопка — та же, что у посетителя сайта.
await page.goto(`${BASE}/fleet`, { waitUntil: "domcontentloaded", timeout: 60_000 });
if (LOGIN && new URL(page.url()).pathname.startsWith("/login")) {
  const [email, ...rest] = LOGIN.split(":");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.locator('input[name="password"]').fill(rest.join(":"));
  const avv = page.getByRole("checkbox").first();
  if (await avv.count()) await avv.check();
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
} else if (new URL(page.url()).pathname.startsWith("/login")) {
  // Кнопка неактивна, пока Turnstile не выдал токен; надпись — «Проверка…».
  const demo = page.getByRole("button", { name: /Demo ansehen|Посмотреть демо|View demo/ }).first();
  try {
    await demo.waitFor({ timeout: HEADED ? 120_000 : 30_000 });
    await page.waitForFunction((el) => !el.disabled, await demo.elementHandle(), { timeout: HEADED ? 120_000 : 30_000 });
  } catch {
    console.error(
      HEADED
        ? "Демо-кнопка так и не стала активной: капча не пройдена или демо не собрано (/login?demo)."
        : "Вход закрыт капчей Turnstile — headless её не проходит. Запусти один раз HEADED=1 npm run qa:mobile:\nсессия сохранится, и дальше прогоны пойдут без окна.",
    );
    await br.close();
    process.exit(1);
  }
  await demo.click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
  await ctx.storageState({ path: STATE });
  console.log(`Сессия сохранена в ${STATE}`);
}

// Окно было нужно только для капчи — замер всегда в одинаковых условиях.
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

// Сетевой журнал для разбивки переходов: запросы RSC (заголовок `rsc: 1`) и JS-чанки.
let log = [];
page.on("requestfinished", async (req) => {
  const t = req.timing();
  const sizes = await req.sizes().catch(() => null);
  log.push({
    url: req.url(),
    rsc: req.headers()["rsc"] === "1",
    js: req.url().includes(".js"),
    start: t.startTime,
    ttfb: t.responseStart > 0 ? t.responseStart - Math.max(t.requestStart, 0) : 0,
    end: t.startTime + t.responseEnd,
    bytes: sizes ? sizes.responseBodySize + sizes.responseHeadersSize : 0,
  });
});

// 1. Холодный старт: чистый кэш, как первый запуск приложения.
await cdp.send("Network.clearBrowserCache");
await page.addInitScript(() => {
  window.__lcp = 0;
  window.__tbt = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__tbt += Math.max(0, e.duration - 50); }).observe({ type: "longtask", buffered: true });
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
    tbt: Math.round(window.__tbt),
    htmlKB: Math.round(nav.transferSize / 1024),
    jsKB: Math.round(js.reduce((s, r) => s + (r.transferSize || 0), 0) / 1024),
    jsFiles: js.length,
  };
});
console.log(`\nХолодный старт /fleet (${NET}):`, cold);
console.log(`LCP ≤ 2500: ${cold.lcp <= 2500 ? "да" : "НЕТ"}`);

// 2. Мягкие переходы: тап по ссылке внутри приложения, как пальцем.
async function softNav(path) {
  log = [];
  const t0 = Date.now();
  const ok = await page.evaluate((href) => {
    const a = document.querySelector(`a[href="${href}"]`);
    if (!a) return false;
    a.click();
    return true;
  }, path);
  if (!ok) await page.evaluate((href) => window.next?.router?.push(href), path);
  await page.waitForURL((u) => u.pathname === path, { timeout: 60_000 }).catch(() => {});
  // Карта KEPgeo готова не по сети (тайлы тянутся долго), а по пометке Task 3:
  // [data-kw-map-ready="1"]. Не появилась за таймаут — «карта не готова», а не зависание.
  // Принятое определение (финальное ревью 16.10): «готова» = метки машин стоят
  // на карте, а не «подложка дорисована» — тайлы Apple в замер не входят.
  let mapReady = null;
  let mapMs = 0;
  if (path === "/kepgeo") {
    mapReady = await page
      .waitForSelector('[data-kw-map-ready="1"]', { timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    mapMs = Date.now() - t0;
  }
  await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {});
  // Готовый экран — нет ни одной пометки ожидания (data-kw-loading, с 10.10; тот же
  // признак у сторожа зависаний и у замера перехода в приложении). До 10.10 здесь
  // ждали «.shimmer», которого в приложении нет, — проверка ничего не проверяла.
  // На сборке без пометок условие выполнено сразу: мерь после выпуска.
  await page.waitForFunction(() => !document.querySelector("[data-kw-loading]"), null, { timeout: 30_000 }).catch(() => {});
  const ms = mapReady === null ? Date.now() - t0 : mapMs;
  const rsc = log.filter((r) => r.rsc);
  const js = log.filter((r) => r.js);
  // Сервер — самое долгое ожидание первого байта RSC; сеть — докачка самого
  // долгого ответа; браузер — остаток. Грубо, но раскладывает «куда смотреть».
  const server = Math.round(Math.max(0, ...rsc.map((r) => r.ttfb)));
  const slowest = Math.round(Math.max(0, ...rsc.map((r) => r.end - r.start)));
  return {
    ms,
    mapReady,
    via: ok ? "ссылка" : "router",
    server,
    net: Math.max(0, slowest - server),
    browser: Math.max(0, ms - slowest),
    rscKB: Math.round(rsc.reduce((s, r) => s + r.bytes, 0) / 1024),
    rscN: rsc.length,
    jsKB: Math.round(js.reduce((s, r) => s + r.bytes, 0) / 1024),
  };
}

// Нормы по строкам: первый вход на карту 2500 мс, возврат на уже прогретую — 300 мс, остальное 1000 мс.
const LIMIT = { "/kepgeo": 2500, "возврат в KEPgeo": 300 };
const limitOf = (name) => LIMIT[name] ?? 1000;
function verdict(name, r, valid = true) {
  if (!valid) return "замер недействителен";
  if (r.mapReady === false) return "карта не готова";
  return r.ms <= limitOf(name) ? "да" : "НЕТ";
}
const rows = [];
for (const r of ROUTES) {
  const first = await softNav(r);
  await softNav("/tools").catch(() => {});
  const again = await softNav(r);
  rows.push({
    раздел: r,
    "первый, мс": first.ms,
    "сервер": first.server,
    "сеть": first.net,
    "браузер": first.browser,
    "RSC, КБ": `${first.rscKB} (${first.rscN})`,
    "JS, КБ": first.jsKB,
    "повторно, мс": r === "/kepgeo" ? "—" : again.ms,
    "норма, мс": limitOf(r),
    как: first.via,
    "в норме": verdict(r, first),
  });
}
// Возврат в KEPgeo: уйти в /employees и вернуться — от тапа до [data-kw-map-ready].
await softNav("/employees").catch(() => {});
const backValid = (await page.evaluate(() => location.pathname)) === "/employees";
const back = await softNav("/kepgeo");
rows.push({
  раздел: "возврат в KEPgeo",
  "первый, мс": back.ms,
  "сервер": back.server,
  "сеть": back.net,
  "браузер": back.browser,
  "RSC, КБ": `${back.rscKB} (${back.rscN})`,
  "JS, КБ": back.jsKB,
  "повторно, мс": "—",
  "норма, мс": limitOf("возврат в KEPgeo"),
  как: back.via,
  "в норме": verdict("возврат в KEPgeo", back, backValid),
});
console.table(rows);
const slow = rows.filter((r) => r["в норме"] !== "да").length;
console.log(`Вне нормы (норма — в колонке «норма, мс»): ${slow} из ${rows.length}`);
await br.close();
