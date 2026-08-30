/**
 * Автоскриншоты для лендинга: логин демо-юзером, обход маршрутов из SHOTS
 * на ВСЕХ локалях приложения, PNG в public/screenshots/<locale>/
 * (390x844 @2x — телефонный вьюпорт).
 * Usage: npx tsx scripts/screenshots.ts   (дев-сервер должен быть запущен)
 *        SCREENSHOTS_LOCALES=de,en — снять подмножество локалей.
 *
 * Локаль приложения живёт в profiles.locale — скрипт переключает её у
 * демо-юзера между прогонами и проверяет по <html lang>, что переключение
 * применилось. Сессия переиспользуется через storageState
 * (.screenshots/auth-state.json); логин через UI — только когда сохранённая
 * сессия отсутствует или протухла. Локальный Turnstile — тестовый ключ
 * Cloudflare (авто-pass).
 */
import { chromium, type Page } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from "fs";
import { resolve } from "path";
import { createHmac } from "node:crypto";
import { LOCALES, t, type Locale } from "../src/lib/i18n/messages";

function loadEnv() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && process.env[m[1].trim()] === undefined) {
      process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  }
}

loadEnv();

const BASE_URL = process.env.SCREENSHOTS_BASE_URL ?? "http://localhost:3000";
const DEMO_ORG_NAME = "Demo Transport GmbH";
const DEMO_EMAIL = process.env.DEMO_EMAIL ?? "demo@kepwise.local";
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? "kepwise-demo";
const OUT_DIR = resolve(process.cwd(), "public/screenshots");
const STATE_FILE = resolve(process.cwd(), ".screenshots/auth-state.json");
const TOTP_SECRET_FILE = resolve(process.cwd(), ".screenshots/demo-totp-secret.txt");

// TOTP-код (RFC 6238) — секрет демо-юзера кладёт scripts/seed-demo.ts.
function totpCode(secret: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of secret.replace(/=+$/, "").toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", Buffer.from(bytes)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const num =
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3];
  return String(num % 1_000_000).padStart(6, "0");
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}
const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

interface Shot {
  route: string;
  filename: string;
  /** i18n-ключ: прокрутить к первому элементу с этим текстом (контент ниже фолда). */
  scrollToKey?: string;
  /** i18n-ключ: кликнуть кнопку с этим текстом (раскрыть свёрнутую секцию). */
  clickKey?: string;
  /** Самостоятельный HTML вне app-shell (отчёт): без ожидания <main>/скелетонов/lang. */
  plain?: boolean;
  /** Снять страницу целиком (для документов-отчётов), а не только вьюпорт. */
  fullPage?: boolean;
  /** Доп. пауза после клика, мс (например, welcome-подсказки ассистента генерирует Haiku). */
  settleMs?: number;
}

/** Маршруты для съёмки. {id} подставляются из БД в resolveShots(). */
async function resolveShots(): Promise<Shot[]> {
  const { data: org } = await supabase
    .from("organizations")
    .select("id")
    .eq("name", DEMO_ORG_NAME)
    .maybeSingle();
  if (!org) {
    throw new Error(`Организация «${DEMO_ORG_NAME}» не найдена — сначала npx tsx scripts/seed-demo.ts`);
  }

  // «Витринный» фургон и новичок с онбордингом 4/8 — стабильные идентификаторы
  // из seed-demo.ts (fleet_number выдаёт БД, поэтому машину ищем по знаку).
  const [{ data: heroVan }, { data: repairVan }, { data: damageVan }, { data: newcomer }] = await Promise.all([
    supabase
      .from("vehicles")
      .select("id")
      .eq("organization_id", org.id)
      .eq("plate_number", "B-DT 2001")
      .maybeSingle(),
    supabase
      .from("vehicles")
      .select("id")
      .eq("organization_id", org.id)
      .eq("plate_number", "B-DT 2002")
      .maybeSingle(),
    supabase
      .from("vehicles")
      .select("id")
      .eq("organization_id", org.id)
      .eq("plate_number", "B-DT 2003")
      .maybeSingle(),
    supabase
      .from("employees")
      .select("id")
      .eq("organization_id", org.id)
      .eq("employee_code", "F-12")
      .maybeSingle(),
  ]);
  if (!heroVan || !repairVan || !damageVan || !newcomer) {
    throw new Error("Демо-данные неполные (нет B-DT 2001/2002/2003 или F-12) — прогони scripts/seed-demo.ts");
  }

  const { data: damageInsp } = await supabase
    .from("vehicle_damage_inspections")
    .select("id")
    .eq("organization_id", org.id)
    .eq("vehicle_id", damageVan.id)
    .eq("status", "submitted")
    .maybeSingle();
  if (!damageInsp) {
    throw new Error("Нет поданного осмотра повреждений — прогони scripts/seed-demo.ts");
  }

  // Продающий набор: показываем весь функционал, ничего тревожного не
  // раскрываем — все страницы в состоянии «как есть» сверху.
  return [
    { route: "/fleet", filename: "fleet-dashboard.png" },
    { route: `/fleet/${heroVan.id}`, filename: "vehicle-card.png" },
    { route: "/fuel", filename: "fuel.png" },
    { route: "/scheduling", filename: "vacation-calendar.png" },
    { route: "/employees", filename: "team.png" },
    { route: `/employees/${newcomer.id}`, filename: "onboarding-checklist.png" },
    { route: "/reminders", filename: "reminders.png" },
    // «Команда и права» (за 2FA-гейтом) — секция безопасности лендинга.
    { route: "/settings/team", filename: "team-permissions.png" },
    // Открытый ИИ-ассистент с welcome-подсказками — секция ИИ лендинга.
    { route: "/fleet", filename: "assistant.png", clickKey: "assistTitle", settleMs: 4000 },
    // Ремонты живут вкладкой в карточке авто (/maintenance — редирект в /fleet).
    { route: `/fleet/${repairVan.id}?tab=repairs`, filename: "repairs.png" },
    { route: `/fleet/${damageVan.id}/damage`, filename: "damage-sketch.png" },
    { route: "/complaints", filename: "complaints.png" },
    // Marktzugang (§§ 4-6 PostG) — секция решений + слайд PQ-KEP лендинга (тексты
    // лендинга не трогаем, см. AGENTS.md): центр готовности и реестр Nachweise.
    // Маршруты /pqkep* удалены вместе с модулем; filename оставлен как есть —
    // на него ссылается src/app/page.tsx (shot("pqkep.png")).
    { route: "/marktzugang", filename: "pqkep.png" },
    { route: "/marktzugang/documents", filename: "pqkep-documents.png" },
    // Полный отчёт о повреждениях (схема, виновник, оценка, 3 подписи) —
    // витрина для лендинга. Самостоятельный HTML, вне app-shell.
    {
      route: `/fleet/${damageVan.id}/damage/report/${damageInsp.id}`,
      filename: "damage-report.png",
      plain: true,
      fullPage: true,
    },
  ];
}

async function assertServerUp() {
  try {
    const res = await fetch(`${BASE_URL}/login`, { redirect: "manual" });
    if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    console.error(`Дев-сервер не отвечает на ${BASE_URL} — запусти npm run dev (или задай SCREENSHOTS_BASE_URL).`);
    console.error(String(err));
    process.exit(1);
  }
}

// В dev networkidle может не наступать (компиляция маршрута, фоновые запросы) —
// везде ждём domcontentloaded, а «данные загружены» определяем по скелетонам.
const GOTO = { waitUntil: "domcontentloaded" as const, timeout: 60_000 };

async function loginViaUi(page: Page) {
  await page.goto(`${BASE_URL}/login`, GOTO);
  await page.fill("#email", DEMO_EMAIL);
  await page.fill("#password", DEMO_PASSWORD);
  await page.check('input[name="consent"]');
  // Кнопка разблокируется, когда Turnstile отдаст токен (тестовый ключ — мгновенно).
  const submit = page.locator('button[type="submit"]');
  await submit.click({ timeout: 20_000 });
  await page.waitForURL(
    (u) => !u.pathname.startsWith("/login") || u.pathname.startsWith("/login/2fa"),
    { timeout: 20_000 },
  );

  // Второй шаг: у демо-юзера включён TOTP (сид) — вводим код из секрета.
  if (new URL(page.url()).pathname.startsWith("/login/2fa")) {
    if (!existsSync(TOTP_SECRET_FILE)) {
      throw new Error(
        "Нужен .screenshots/demo-totp-secret.txt (кладёт seed-demo.ts). " +
          "Если фактор уже включён, а секрет утерян — удали фактор в Supabase Studio и пересей.",
      );
    }
    const secret = readFileSync(TOTP_SECRET_FILE, "utf8").trim();
    const codeInput = page.locator('input[inputmode="numeric"]');
    await codeInput.fill(totpCode(secret));
    await page.locator('div:has(> input[inputmode="numeric"]) button').first().click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
  }
}

/** Данные загружены = на странице не осталось скелетонов (.shimmer — только page-skeleton). */
async function waitForData(page: Page) {
  await page.waitForSelector("main", { state: "visible", timeout: 30_000 });
  await page.waitForFunction(() => !document.querySelector(".shimmer"), undefined, {
    timeout: 30_000,
  });
  // Небольшая пауза на шрифты/изображения после исчезновения скелетона.
  await page.waitForTimeout(600);
}

async function shoot(page: Page, locale: Locale, shot: Shot) {
  await page.goto(`${BASE_URL}${shot.route}`, GOTO);
  // Значок дев-режима Next.js («N» слева внизу) — не часть продукта, прячем.
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  if (shot.plain) {
    // Отчёт — самостоятельный HTML: без app-shell, скелетонов и <html lang>.
    // Плавающие кнопки онлайн-просмотра («Поделиться», «←», .noprint) — не
    // часть документа: при печати они тоже скрыты.
    await page.addStyleTag({ content: ".noprint{display:none!important}" });
    await page.waitForLoadState("load");
    await page.waitForTimeout(800);
  } else {
    // Локаль применилась? Корневой layout ставит <html lang> из profiles.locale.
    await page.waitForFunction((l) => document.documentElement.lang === l, locale, {
      timeout: 15_000,
    });
    await waitForData(page);
  }
  if (shot.clickKey) {
    await page
      .getByRole("button", { name: t(locale, shot.clickKey) })
      .first()
      .click({ timeout: 10_000 });
    await page.waitForTimeout(shot.settleMs ?? 300);
  }
  if (shot.scrollToKey) {
    const target = page.getByText(t(locale, shot.scrollToKey)).first();
    await target.scrollIntoViewIfNeeded({ timeout: 10_000 });
    await page.waitForTimeout(300);
  }
  const dir = resolve(OUT_DIR, locale);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: resolve(dir, shot.filename), fullPage: shot.fullPage ?? false });
}

async function main() {
  await assertServerUp();
  const shots = await resolveShots();

  const requested = process.env.SCREENSHOTS_LOCALES?.split(",").map((s) => s.trim());
  const locales = requested
    ? LOCALES.filter((l) => requested.includes(l))
    : LOCALES;
  if (!locales.length) throw new Error(`SCREENSHOTS_LOCALES не совпал ни с одной из локалей: ${LOCALES.join(",")}`);

  // Локаль приложения хранится в профиле — находим id демо-юзера один раз.
  const { data: userList } = await supabase.auth.admin.listUsers();
  const demoUser = userList.users.find((u) => u.email === DEMO_EMAIL);
  if (!demoUser) throw new Error(`Юзер ${DEMO_EMAIL} не найден — прогони scripts/seed-demo.ts`);

  mkdirSync(resolve(STATE_FILE, ".."), { recursive: true });

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    ...(existsSync(STATE_FILE) ? { storageState: STATE_FILE } : {}),
  });
  // Cookie-баннер (информационный) перекрывал бы низ каждого кадра — гасим заранее.
  await context.addInitScript(() => {
    try {
      localStorage.setItem("kepwise-cookie-ack", "1");
    } catch {}
  });
  const page = await context.newPage();

  // Сессия из storageState ещё жива? Если редиректит на /login — логинимся заново.
  await page.goto(`${BASE_URL}/fleet`, GOTO);
  if (new URL(page.url()).pathname.startsWith("/login")) {
    console.log("Логин через UI:", DEMO_EMAIL);
    await loginViaUi(page);
    await context.storageState({ path: STATE_FILE });
  } else {
    console.log("Сессия из storageState переиспользована");
  }

  for (const locale of locales) {
    // Контент приложения локализуется по profiles.locale, а корневой
    // <html lang> — по cookie kepwise-locale: переключаем оба.
    const { error } = await supabase
      .from("profiles")
      .update({ locale })
      .eq("id", demoUser.id);
    if (error) throw error;
    await context.addCookies([{ name: "kepwise-locale", value: locale, url: BASE_URL }]);

    for (const shot of shots) {
      await shoot(page, locale, shot);
    }
    console.log(`✓ ${locale}: ${shots.length} скриншотов → public/screenshots/${locale}/`);
  }

  await browser.close();

  // Dev-оптимизатор next/image кэширует старые версии перезаписанных PNG и
  // отдаёт их лендингу как ни в чём не бывало — чистим его кэш после каждой
  // пересъёмки (на проде неактуально: ассеты неизменяемы в рамках деплоя).
  rmSync(resolve(process.cwd(), ".next/cache/images"), { recursive: true, force: true });

  // Cache-buster: новая версия пересъёмки попадает в URL картинок лендинга
  // (?v=…) — старые кадры не сможет отдать ни один кэш (браузер, оптимизатор).
  const version = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
  writeFileSync(
    resolve(process.cwd(), "src/lib/landing/shots-version.ts"),
    "// АВТОГЕНЕРИРУЕТСЯ scripts/screenshots.ts при каждой пересъёмке скриншотов.\n" +
      "// Версия попадает в URL картинок лендинга (?v=…): любой кэш — браузера или\n" +
      "// оптимизатора next/image — промахивается после пересъёмки и не может отдать\n" +
      "// старую версию кадра. Руками не менять.\n" +
      `export const SHOTS_VERSION = "${version}";\n`,
  );
  console.log("SHOTS_VERSION →", version);

  console.log(`\nГотово: ${locales.length} локалей × ${shots.length} экранов = ${locales.length * shots.length} PNG.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
