/**
 * Автоскриншоты для лендинга: логин демо-юзером, обход маршрутов из SHOTS
 * на ВСЕХ локалях приложения, PNG в public/screenshots/<locale>/
 * (390x844 @2x — телефонный вьюпорт).
 * Usage: npx tsx scripts/screenshots.ts   (дев-сервер должен быть запущен)
 *        SCREENSHOTS_LOCALES=de,en — снять подмножество локалей.
 *        SCREENSHOTS_ONLY=birthday.png — снять подмножество экранов. Нужно,
 *        когда состояние базы для кадра мешает остальным: праздничная плашка
 *        именинника висит поверх КАЖДОГО экрана, поэтому день рождения
 *        переставляют на сегодня и снимают этим ключом отдельным проходом.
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
import { addDays, defaultWeek } from "../src/lib/tourenplanung/week";
import { todayIn } from "../src/lib/i18n/datetime";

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
  /**
   * Выбрать первый непустой вариант в первом <select>. Мастер передачи до
   * выбора водителя показывает один пустой список — снимок такого экрана
   * бесполезен: форма разворачивается только после выбора.
   */
  pickFirstOption?: boolean;
}

/** Маршруты для съёмки. {id} подставляются из БД в resolveShots(). */
async function resolveShots(): Promise<Shot[]> {
  const { data: org } = await supabase
    .from("organizations")
    .select("id, timezone, vacation_week")
    .eq("name", DEMO_ORG_NAME)
    .maybeSingle();
  if (!org) {
    throw new Error(`Организация «${DEMO_ORG_NAME}» не найдена — сначала npx tsx scripts/seed-demo.ts`);
  }

  // Снимаем только то, что реально стоит на лендинге: каждый лишний экран —
  // это 6 локалей × ~600 КБ в репозитории при каждой пересъёмке.
  // «Витринный» фургон и новичок с онбордингом 4/8 — стабильные идентификаторы
  // из seed-demo.ts (fleet_number выдаёт БД, поэтому машину ищем по знаку).
  const { data: heroVan } = await supabase
    .from("vehicles")
    .select("id")
    .eq("organization_id", org.id)
    .eq("plate_number", "B-DT 2001")
    .maybeSingle();
  if (!heroVan) {
    throw new Error("Демо-данные неполные (нет B-DT 2001) — прогони scripts/seed-demo.ts");
  }

  // Именинник: сид по флагу DEMO_BIRTHDAY_TODAY ставит день рождения F-03 на
  // сегодня — иначе праздничную карточку снять негде.
  const { data: birthdayEmp } = await supabase
    .from("employees")
    .select("id")
    .eq("organization_id", org.id)
    .eq("employee_code", "F-03")
    .maybeSingle();

  // Подписанный акт выдачи B-DT 2003 — у неё открытые повреждения, и акт получается со
  // схемой и метками; его снимок кладёт seed-demo.ts.
  const { data: actVan } = await supabase
    .from("vehicles")
    .select("id")
    .eq("organization_id", org.id)
    .eq("plate_number", "B-DT 2003")
    .maybeSingle();
  const { data: heroAct } = actVan
    ? await supabase
        .from("vehicle_handovers")
        .select("id, vehicle_id")
        .eq("organization_id", org.id)
        .eq("vehicle_id", actVan.id)
        .eq("status", "submitted")
        .not("to_employee_id", "is", null)
        .order("submitted_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null };
  if (!heroAct) {
    throw new Error("Нет подписанного акта выдачи B-DT 2003 — прогони scripts/seed-demo.ts");
  }

  // Продающий набор: показываем весь функционал, ничего тревожного не
  // раскрываем — все страницы в состоянии «как есть» сверху.
  // Неделю плана считаем ровно так же, как продукт: по поясу организации и по её
  // рабочей неделе. UTC-дата здесь давала расхождение на целую неделю в ночь с
  // пятницы на субботу (до двух ночи по Берлину UTC ещё пятница), и кадры
  // Tourenplanung уезжали на лендинг пустыми.
  const today = todayIn(org.timezone as string | null);
  const planWeek = defaultWeek(today, (org.vacation_week as "mon_fri" | "mon_sat" | null) ?? "mon_fri");

  // Сид расставляет замены относительно ТОЙ ЖЕ недели. Засеяли на прошлой
  // неделе, снимаем на этой — доска пустая, а скрипт этого не заметит: экран
  // отрисуется, кадр получится, на лендинг уедет пустая сетка. Проверяем.
  const { count: planCount } = await supabase
    .from("tour_plan_entries")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", org.id)
    .gte("plan_date", planWeek)
    .lte("plan_date", addDays(planWeek, 4))
    .is("removed_at", null);
  if (!planCount) {
    throw new Error(
      `В демо-организации нет записей плана туров на неделю с ${planWeek} — ` +
        "кадры Tourenplanung вышли бы пустыми. Сид идемпотентен и поверх старых " +
        "записей ничего не допишет — нужен полный пересев:\n" +
        "  npm run db:reset && docker restart supabase_kong_kepwise && npm run seed && npm run seed:demo",
    );
  }

  // Кадр «День» — план дня курьеров FLEX (245): нужен день, где записи есть.
  // `scripts/seed-demo.ts` (блок «Дни курьеров FLEX») кладёт их трём FLEX на будни
  // прошлого и текущего месяца до сегодня, поэтому берём последний день не позже
  // сегодня, где записано хотя бы три курьера.
  const { data: courierRows } = await supabase
    .from("courier_day_entries")
    .select("plan_date")
    .eq("organization_id", org.id)
    .is("removed_at", null)
    .lte("plan_date", today)
    .order("plan_date", { ascending: false })
    .limit(300);
  const perDay = new Map<string, number>();
  for (const r of courierRows ?? []) perDay.set(r.plan_date as string, (perDay.get(r.plan_date as string) ?? 0) + 1);
  const courierDay = [...perDay].find(([, n]) => n >= 3)?.[0];
  if (!courierDay) {
    // Блок сида пишет дни курьеров, только пока в организации их нет вовсе: пустую таблицу он
    // заполнит сам, а поверх старых записей ничего не допишет.
    const none = !(courierRows ?? []).length;
    throw new Error(
      "В демо-организации нет дня до сегодня, где записаны хотя бы три курьера FLEX, — " +
        "кадр «День» вышел бы пустым. " +
        (none
          ? "Записей дней курьеров нет вовсе: их кладёт scripts/seed-demo.ts, достаточно\n  npm run seed:demo"
          : "Записи есть, но такого дня среди них нет (сид давний или записи правили руками), а " +
            "seed-demo поверх существующих ничего не допишет — нужен полный пересев:\n" +
            "  npm run db:reset && docker restart supabase_kong_kepwise && npm run seed && npm run seed:demo"),
    );
  }

  return [
    { route: "/fleet", filename: "fleet-dashboard.png" },
    { route: `/fleet/${heroVan.id}`, filename: "vehicle-card.png" },
    // «Команда и права» (за 2FA-гейтом) — секция безопасности лендинга.
    { route: "/settings/team", filename: "team-permissions.png" },
    // Открытый ИИ-ассистент с welcome-подсказками — секция ИИ лендинга.
    { route: "/fleet", filename: "assistant.png", clickKey: "assistTitle", settleMs: 4000 },
    // Ремонты живут вкладкой в карточке авто (/maintenance — редирект в /fleet).
    // Tourenplanung (135) — три ответа трём людям: неделя диспетчеру, день
    // курьеров FLEX (245) — кто сегодня где, лист на стену — в цех.
    { route: "/tourenplanung", filename: "tourenplanung.png" },
    { route: `/tourenplanung?view=day&date=${courierDay}`, filename: "tourenplanung-day.png" },
    { route: "/tourenplanung?view=sheet", filename: "tourenplanung-sheet.png" },
    // Marktzugang (§ 6 PostG) — центр готовности и реестр Nachweise.
    { route: "/marktzugang", filename: "marktzugang.png" },
    { route: "/marktzugang/documents", filename: "marktzugang-documents.png" },
    // Модули, появившиеся после июльской съёмки: импорт, мастерская, карты,
    // страховки, передача авто, телематика, праздники.
    { route: "/import", filename: "import.png" },
    { route: "/workshop/stock", filename: "workshop-stock.png" },
    { route: "/cards/registry", filename: "cards.png" },
    { route: "/insurance", filename: "insurance.png" },
    // Возврат, а не выдача: в демо-парке занятых машин больше, чем свободных,
    // и экран возврата гарантированно не пустой.
    { route: "/fleet/handover?mode=return", filename: "handover.png", pickFirstOption: true },
    { route: "/settings/telematics", filename: "telematics.png", scrollToKey: "telemMatchTitle" },
    ...(birthdayEmp ? [{ route: `/employees/${birthdayEmp.id}`, filename: "birthday.png" }] : []),
    // Настоящий Übergabeprotokoll витринного фургона (24.10): секция «Übergabe»
    // лендинга говорит об акте передачи — и показывает его, а не отчёт о повреждениях
    // с тремя подписями. Снимок кладёт seed-demo.ts. Самостоятельный HTML, вне app-shell.
    {
      route: `/fleet/${heroAct.vehicle_id}/handover-report/${heroAct.id}`,
      filename: "handover-report.png",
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
  if (shot.pickFirstOption) {
    const select = page.locator("select").first();
    const value = await select
      .locator("option")
      .nth(1)
      .getAttribute("value");
    if (value) {
      await select.selectOption(value);
      await page.waitForTimeout(1200);
    }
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
  const allShots = await resolveShots();
  const only = process.env.SCREENSHOTS_ONLY?.split(",").map((s) => s.trim());
  const shots = only ? allShots.filter((s) => only.includes(s.filename)) : allShots;
  if (!shots.length) throw new Error(`SCREENSHOTS_ONLY не совпал ни с одним экраном: ${allShots.map((s) => s.filename).join(",")}`);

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
      // Оформление лендинга — тёмное с чёрным стеклом, как было до 244 (спек Liquid
      // Glass, Р8): и в профиле (его сверяет оболочка), и в куке первой отрисовки.
      // Без этого «Авто» Playwright снял бы лендинг светлым.
      .update({ locale, theme: "dark", ui_style: "liquid_black" })
      .eq("id", demoUser.id);
    if (error) throw error;
    await context.addCookies([
      { name: "kepwise-locale", value: locale, url: BASE_URL },
      { name: "kw-look", value: "dark.black", url: BASE_URL },
    ]);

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
