#!/usr/bin/env node
// scripts/qa-routes.mjs — обход всех страниц приложения под живой сессией.
//
// Закрывает дыру, которую не видит ни сборка, ни тесты: страница собирается
// зелёной и падает пятисоткой при открытии. Реальный случай — серверное
// действие в разметке замкнуло функцию из области компонента: `npm run build`
// прошёл, карточка документов сотрудника не открывалась вовсе.
//
// Проходы по маршрутам из qa/map.json:
//   • сотрудник с правами        — страницы открываются;
//   • сотрудник без части прав    — уводит редиректом, а не падает;
//   • организация только для чтения — ни одной пятисотки от «Сохранить»
//     (первый прогон 11.09 нашёл пять таких мест);
//   • пустая организация          — ни одного обязательного списка без строк
//     (тот же прогон нашёл пять; один такой уехал на прод).
//
// Гнать против прод-сборки (`npm run build && npm run start`): в dev первое
// открытие страницы компилируется и упирается в таймаут.
//
// Запуск: npm run qa:routes   (QA_BASE_URL=http://localhost:3100 для прод-сборки)

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { createHmac } from "node:crypto";

const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.QA_PASSWORD ?? "kepwise-demo";
const CONTAINER = process.env.KEPWISE_DB_CONTAINER ?? "supabase_db_kepwise";

const map = JSON.parse(readFileSync("qa/map.json", "utf8"));

const psql = (sql) =>
  execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-c", sql], {
    encoding: "utf8",
  }).trim();

const orgId = (name) => psql(`select id from organizations where name = '${name}' limit 1`);

/** Маршруты с [id] подставляем реальными значениями из базы указанной организации. */
function realIds(org) {
  const q = (sql) => psql(sql.replace(/\$ORG/g, org));
  return {
    employee: q("select id from employees where organization_id='$ORG' and employee_code <> 'IMP01' limit 1"),
    bare: q("select id from employees where organization_id='$ORG' and employee_code = 'IMP01' limit 1"),
    vehicle: q("select id from vehicles where organization_id='$ORG' and not is_archived limit 1"),
    policy: q("select id from insurance_policies where organization_id='$ORG' limit 1"),
    fine: q("select id from fines where organization_id='$ORG' order by occurred_at desc limit 1"),
    accident: q("select id from accidents where organization_id='$ORG' order by occurred_at desc limit 1"),
    card: q("select id from fuel_cards where organization_id='$ORG' limit 1"),
    // Склад и оборудование мастерской лежат на головной организации фирмы (246, company_id);
    // ремонт - по организации машины (247), он же покрывает /workshop/repairs/[id].
    stock: q("select id from workshop_items where company_id = (select coalesce(parent_id, id) from organizations where id='$ORG') limit 1"),
    repair: q("select id from repairs where company_id = (select coalesce(parent_id, id) from organizations where id='$ORG') limit 1"),
    complaint: q("select id from complaints where organization_id='$ORG' limit 1"),
    // Требование GLS (267): открытое, если есть, — у него форма правки и все блоки карточки.
    warenschaden: q("select id from warenschaden_claims where organization_id='$ORG' order by (status = 'open') desc, created_at desc limit 1"),
    // Заправка — не машина: у /fuel/transactions/[id] свой идентификатор (см. expand).
    fuelTx: q("select id from fuel_transactions where organization_id='$ORG' order by occurred_at desc limit 1"),
    // История KEPgeo адресуется veh_N точки, не id машины парка (/kepgeo/[id]/history).
    // Берём машину с самым свежим замером: точки сида выдуманы, и у локального KEPgeo их
    // машин нет — история отвечала «чужая машина» и красила обход (11.11). Свежий замер —
    // от провайдера, если он подключён; без него остаётся точка сида, как раньше.
    kepgeoVehicle: q("select external_id from vehicle_positions where organization_id='$ORG' order by fetched_at desc nulls last, external_id limit 1"),
  };
}

const skipped = new Set();

/** Прошлый календарный месяц «ГГГГ-ММ» в поясе сида (Европа/Берлин). */
function previousMonthKey() {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit" })
    .format(new Date()).split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

function expand(route, ids) {
  if (!route.includes("[")) return [route];
  // Сегмент адреса → чем подставлять. Угадывать нельзя: чужой идентификатор
  // даёт 404, и прогон рапортует о поломке там, где её нет.
  const guess = {
    employees: ids.employee,
    fleet: ids.vehicle,
    inspection: ids.vehicle,
    insurance: ids.policy,
    fines: ids.fine,
    accidents: ids.accident,
    registry: ids.card,
    stock: ids.stock,
    maintenance: ids.repair,
    repairs: ids.repair,
    complaints: ids.complaint,
    warenschaden: ids.warenschaden,
    fuel: ids.vehicle,
    kepgeo: ids.kepgeoVehicle,
    // /worktime/[employeeId] — тот же сотрудник организации: страница месяца сотрудника.
    worktime: ids.employee,
  };
  // Точные правила — ПЕРЕД угадыванием по сегменту: у /fuel/transactions/[id] сегмент
  // «fuel» тоже совпадает, и туда подставлялся id МАШИНЫ. Страница отдавала 404, а обход
  // ругается только на 500 — карточка заправки не отрисовывалась ни в одном прогоне.
  // /fuel/audit/[month] — ключ месяца «ГГГГ-ММ», а не id: с id машины страница месяца
  // уводила на список, и экран месяца не отрисовывался ни в одном прогоне. Прошлый месяц —
  // завершённый: у него есть шаги и журнал (текущий показывает только «месяц идёт»).
  const exact = [["/fuel/transactions/", ids.fuelTx], ["/fuel/audit/", previousMonthKey()]];
  const direct = exact.find(([prefix]) => route.startsWith(prefix));
  const seg = Object.keys(guess).find((k) => route.includes(`/${k}/`));
  const id = direct ? direct[1] : seg ? guess[seg] : null;
  // Не знаем, чем подставить (или в организации такой записи нет) — не
  // выдумываем: маршрут уйдёт в «не проверено».
  if (!id) { skipped.add(route); return []; }
  if ((route.match(/\[/g) ?? []).length > 1) { skipped.add(route); return []; }
  return [route.replace(/\[[^\]]+\]/, id)];
}

async function login(page, email, base = BASE) {
  await page.context().clearCookies();
  await page.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  const consent = page.locator('input[type="checkbox"]').first();
  if (await consent.count()) { try { await consent.check({ timeout: 1500 }); } catch {} }
  await page.getByRole("button", { name: /Войти|Anmelden|Sign in/ }).click();
  await page.waitForTimeout(3500);
  // Платформенный аккаунт с аутентификатором: код берём из локального секрета
  // (.env.admin-totp.local, только на машине разработчика) — иначе кабинет и
  // статистику до гейта 2FA не отрисовать.
  if (page.url().includes("/login/2fa")) {
    const secret = totpSecret();
    if (!secret) throw new Error(`нужен код 2FA для ${email}, а .env.admin-totp.local нет`);
    await page.locator('input[placeholder="000000"], input[inputmode="numeric"]').first().fill(totp(secret));
    await page.getByRole("button", { name: /Подтвердить|Bestätigen|Confirm|Войти|Anmelden/ }).first().click();
    await page.waitForTimeout(3500);
  }
  if (page.url().includes("/login")) throw new Error(`вход не удался: ${email}`);
}

function totpSecret() {
  try {
    const m = readFileSync(".env.admin-totp.local", "utf8").match(/ADMIN_TOTP_SECRET=([A-Z2-7]+)/);
    return m?.[1] ?? null;
  } catch { return null; }
}

function totp(secret) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret) bits += A.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const t = Math.floor(Date.now() / 1000 / 30);
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(t));
  const h = createHmac("sha1", key).update(msg).digest(); const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}

// Проверки в DOM, которые ловят «форма выглядит рабочей, а отправить нельзя».
const DOM_CHECKS = {
  // Обязательный список без единого настоящего варианта: браузер молча
  // блокирует отправку, человек видит пустую рамку и думает, что интерфейс сломан.
  emptyRequiredSelect: () =>
    [...document.querySelectorAll("select[required]")]
      // Отключённый список — не тупик: рядом с ним стоит объяснение, и
      // браузер `required` на disabled не проверяет.
      .filter((s) => !s.disabled && [...s.options].filter((o) => o.value).length === 0)
      .map((s) => s.name || s.id || "(без имени)"),
};

const PETRU = "(select id from auth.users where email = 'petru@kepwise.local')";
const saved = {};

const PASSES = [
  { org: "KEP Pilot", email: "eval@kepwise.local", label: "сотрудник с правами" },
  { org: "KEP Pilot", email: "ciprian@kepwise.local", label: "сотрудник без части прав" },
  {
    org: "KEP Pilot", email: "eval@kepwise.local", label: "организация только для чтения",
    before: (org) => psql(`update subscriptions set status = 'read_only' where organization_id = '${org}'`),
    after: (org) => psql(`update subscriptions set status = 'active' where organization_id = '${org}'`),
  },
  { org: "Demo Nord", email: "empty@kepwise.local", label: "пустая организация", dom: ["emptyRequiredSelect"] },
  {
    // Роль без автопарка: до 11.09 /fleet ↔ /login зацикливались. Права
    // возвращаются как были — их читаем и записываем обратно.
    org: "KEP Pilot", email: "petru@kepwise.local", label: "только топливо",
    before: (org) => {
      saved.petru = psql(`select module_access from organization_members where organization_id = '${org}' and user_id = ${PETRU}`);
      psql(`update organization_members set module_access = '{"fuel":"view"}' where organization_id = '${org}' and user_id = ${PETRU}`);
    },
    after: (org) => psql(`update organization_members set module_access = '${saved.petru}' where organization_id = '${org}' and user_id = ${PETRU}`),
  },
  {
    // Право «Отчёты» без прав на модули (спек досье § 8): хаб и досье открываются,
    // а страницы модулей по-прежнему уводят — право не расширяет доступ к экранам.
    org: "KEP Pilot", email: "petru@kepwise.local", label: "только отчёты",
    renders: ["/reports", "/reports/vehicle"],
    // «/fuel/audit», а не «/fuel»: сам /fuel перенаправляет на «Аудит» КАЖДОГО, и проверка
    // на нём проходила бы и при открытом без права экране.
    redirects: ["/fleet", "/fuel/audit", "/maintenance", "/workshop/repairs", "/workshop/overview", "/complaints", "/scheduling"],
    before: (org) => {
      saved.petruReports = psql(`select module_access from organization_members where organization_id = '${org}' and user_id = ${PETRU}`);
      psql(`update organization_members set module_access = '{"reports":"view"}' where organization_id = '${org}' and user_id = ${PETRU}`);
    },
    after: (org) => psql(`update organization_members set module_access = '${saved.petruReports}' where organization_id = '${org}' and user_id = ${PETRU}`),
  },
];

// Кабинет живёт на админском хосте: QA_ADMIN_BASE_URL=http://admin.localhost:3100
// добавляет проход платформенного аккаунта по /platform/stats/** (до гейта 2FA:
// у сида админа нет аутентификатора, страница отдаёт регистрацию — это уже
// рендер requirePlatformPage, ошибки ключей и RPC в нём видны).
const ADMIN_BASE = process.env.QA_ADMIN_BASE_URL ?? "";
if (ADMIN_BASE) {
  PASSES.push({
    org: "KEP Pilot", email: "admin@kepwise.local", label: "платформа на админском хосте",
    base: ADMIN_BASE,
    only: ["/platform", "/platform/kepgeo", "/platform/stats", "/platform/stats/companies", "/platform/stats/people", "/platform/stats/load"],
  });
}

// Экраны, которые открывает параметр адреса, а не маршрут (карта знает их как `params`).
// `/workshop/stock?low=1` — вход с плитки «Закупить» обзора мастерской: тот же склад с
// раскрытым списком «ниже минимума» (или строкой «ниже минимума ничего нет»).
const DASH_ROUTES = [
  ...map.routes.filter((r) => r.params.includes("dash")).map((r) => `${r.route}?dash=1`),
  "/workshop/stock?low=1",
];

const problems = [];
const browser = await chromium.launch();

// QA_PASS=пустая — перегнать один проход (подстрока метки), не все четыре.
const ONLY = process.env.QA_PASS ?? "";

for (const pass of PASSES) {
  if (ONLY && !pass.label.includes(ONLY)) continue;
  const org = orgId(pass.org);
  if (!org) { problems.push({ account: pass.label, route: "-", kind: "нет организации", detail: pass.org }); continue; }
  const ids = realIds(org);
  const context = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  // `/_vercel/*` (Speed Insights) отдаёт только сам Vercel: локально это 404 на каждой
  // странице — 133 одинаковые находки на проход, за которыми не видно настоящих.
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    if (m.location()?.url?.includes("/_vercel/") || m.text().includes("/_vercel/")) return;
    errors.push(m.text().slice(0, 200));
  });
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  // Петля редиректов не даёт ни 500, ни ошибки в консоли — только десятки
  // навигаций подряд (/fleet ↔ /login у роли без автопарка, 11.09).
  //
  // Считаем смену адреса, а не события: роутер Next на каждой странице шлёт 2–3
  // `framenavigated` на тот же URL, и две честные переадресации (/maintenance →
  // /workshop/repairs → /tools у роли без мастерской) давали «9 навигаций» — 16
  // ложных петель 19.10. Петля — возврат на уже пройденный адрес или цепочка
  // длиннее разумной.
  let hops = [];
  page.on("framenavigated", (f) => {
    if (f !== page.mainFrame()) return;
    const u = new URL(f.url());
    const at = u.pathname + u.search;
    if (hops[hops.length - 1] !== at) hops.push(at);
  });
  // Цепочка — от первого появления проверяемого адреса: последний `framenavigated`
  // прошлой страницы долетает уже после сброса и дал бы ложную «петлю» /tools → … → /tools.
  const redirectLoop = (route) => {
    const start = hops.findIndex((h) => h.split("?")[0] === route.split("?")[0]);
    const chain = start >= 0 ? hops.slice(start) : hops;
    return new Set(chain).size < chain.length || chain.length > 6 ? chain.join(" → ") : null;
  };

  try {
    pass.before?.(org);
    const base = pass.base ?? BASE;
    await login(page, pass.email, base);

    const targets = pass.only ?? [
      ...map.routes.flatMap((r) => expand(r.route, ids)),
      ...(ids.bare ? [`/employees/${ids.bare}`] : []),
      // Дашборд по кнопке (спек 2026-10-12): тот же адрес раздела с `?dash=1` рисует
      // дашборд вместо списка — отдельный экран, и на телефонной ширине обхода (430 px)
      // без параметра он не отрисовывается ни в одном проходе. Обзор мастерской —
      // свой маршрут (/workshop/overview) и уже есть в карте.
      ...DASH_ROUTES,
    ];

    for (const route of targets) {
      errors.length = 0;
      hops = [];
      let status = 0;
      try {
        const res = await page.goto(base + route, { waitUntil: "domcontentloaded", timeout: 45000 });
        status = res?.status() ?? 0;
        await page.waitForTimeout(700);
      } catch (e) {
        const text = String(e);
        if (/interrupted by another navigation/i.test(text)) {
          await page.waitForTimeout(1500);
          const loop = redirectLoop(route);
          if (loop) problems.push({ account: pass.label, route, kind: "петля редиректов", detail: loop.slice(0, 300) });
          continue;
        }
        problems.push({ account: pass.label, route, kind: "не открылась", detail: text.slice(0, 160) });
        continue;
      }
      if (status >= 500) { problems.push({ account: pass.label, route, kind: `HTTP ${status}` }); continue; }
      // Кабинет живёт на админском хосте (ADMIN_HOST): на клиентском обычному
      // аккаунту /platform отдаёт 404 намеренно — это не поломка.
      if (route.startsWith("/platform") && status === 404) continue;
      const loop = redirectLoop(route);
      if (loop) { problems.push({ account: pass.label, route, kind: "петля редиректов", detail: loop.slice(0, 300) }); continue; }
      // Ожидания прохода: страница с правом должна отрисоваться на своём адресе,
      // без права — увести в другое место (а не отдать экран или 500).
      const landed = new URL(page.url()).pathname;
      // Ожидания прохода заданы адресами без параметров: `/fleet?dash=1` у роли без
      // автопарка должен увести так же, как `/fleet`.
      const routePath = route.split("?")[0];
      if (pass.renders?.includes(routePath) && landed !== routePath) {
        problems.push({ account: pass.label, route, kind: "не открылась под правом", detail: `увело на ${landed}` });
        continue;
      }
      if (pass.redirects?.includes(routePath) && landed === routePath) {
        problems.push({ account: pass.label, route, kind: "открылась без права", detail: `HTTP ${status}` });
        continue;
      }
      const real = errors.filter((t) => !/favicon|beforeinstallprompt|Download the React DevTools/i.test(t));
      if (real.length) problems.push({ account: pass.label, route, kind: "ошибка в консоли", detail: real[0] });

      for (const check of pass.dom ?? []) {
        const hits = await page.evaluate(DOM_CHECKS[check]);
        if (hits.length) problems.push({ account: pass.label, route, kind: check, detail: hits.join(", ") });
      }
    }
    console.log(`${pass.label}: пройдено ${targets.length} страниц`);
  } catch (e) {
    problems.push({ account: pass.label, route: "/login", kind: "вход", detail: String(e).slice(0, 160) });
  } finally {
    pass.after?.(org);
    await context.close();
  }
}

await browser.close();

if (skipped.size) console.log(`\nНе проверено (нечем подставить идентификатор): ${[...skipped].join(", ")}`);
if (problems.length) {
  console.error(`\n✗ Находок: ${problems.length}`);
  for (const p of problems) console.error(`  [${p.account}] ${p.route} — ${p.kind}${p.detail ? ": " + p.detail : ""}`);
  process.exit(1);
}
console.log("\n✓ Все страницы открываются, ошибок в консоли нет, пустых обязательных списков нет");
