/**
 * Съёмка витринной фирмы: один прогон — два набора кадров на ВСЕХ локалях приложения.
 *
 *   • лендинг — public/screenshots/<locale>/<файл>.png, телефон 390×844 @2x
 *     (и один широкий кадр с компьютера 1440×900 @2x);
 *   • App Store — .screenshots/appstore/<locale>/NN-имя.jpg, 1206×2622: экран 402×874 @3x
 *     в рамке телефона со строкой-обещанием сверху (scripts/showcase/store.ts).
 *
 * Usage: npm run screenshots          — пересобрать фирму (seed:showcase) и снять всё;
 *        npx tsx scripts/screenshots.ts — только съёмка (дев-сервер должен быть запущен).
 *        SCREENSHOTS_LOCALES=de,en — подмножество локалей.
 *        SCREENSHOTS_ONLY=kepgeo,chat — подмножество кадров (ключи из списка ниже).
 *        SCREENSHOTS_SETS=landing | store | ipad — наборы через запятую (по умолчанию landing,store;
 *        ipad — только по явной просьбе: iPad 13" в альбоме, .screenshots/appstore-ipad/<locale>/NN-имя.jpg,
 *        2752×2064, экран 1376×1032 @2x в раскладке планшета — те же 10 кадров и заголовки, что у телефона).
 *        SCREENSHOTS_SKIP=chat — все кадры, кроме названных (чат до 15:00 неполный, см. main).
 *
 * Фирму собирает scripts/seed-showcase.ts: одна на оба набора, чтобы люди, машины и цифры
 * на сайте и в сторе совпадали (до 10.11 их снимали с трёх разных фирм).
 *
 * Вход — без формы и капчи (scripts/showcase/session.ts): сессию выдаёт служебный ключ
 * локального стека. Локаль приложения живёт в profiles.locale — скрипт переключает её у
 * владельца между прогонами и проверяет по <html lang>, что переключение применилось.
 *
 * День рождения — отдельный проход: праздничная плашка именинника висит поверх КАЖДОГО
 * экрана, поэтому `SHOWCASE_BIRTHDAY_TODAY=1 npm run seed:showcase`, затем
 * `SCREENSHOTS_ONLY=birthday`, затем обычный `npm run seed:showcase`.
 */
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from "fs";
import { resolve } from "path";
import { LOCALES, t, type Locale } from "../src/lib/i18n/messages";
import { addDays, defaultWeek } from "../src/lib/tourenplanung/week";
import { todayIn } from "../src/lib/i18n/datetime";
import { demoLive } from "../src/lib/demo/live";
import { SHOWCASE_ACCOUNTS, SHOWCASE_COMPANY, SHOWCASE_OWNER } from "./showcase/cast";
import { startMockKepgeo } from "./showcase/mock-kepgeo";
import { sessionCookies } from "./showcase/session";
import {
  composeIpadFrame,
  composeStoreFrame,
  IPAD_SCALE,
  IPAD_USER_AGENT,
  IPAD_VIEWPORT,
  STORE_CAPTIONS,
  STORE_SCALE,
  STORE_VIEWPORT,
} from "./showcase/store";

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
const LANDING_DIR = resolve(process.cwd(), "public/screenshots");
const STORE_DIR = resolve(process.cwd(), ".screenshots/appstore");
const STORE_RAW_DIR = resolve(process.cwd(), ".screenshots/appstore-raw");
const IPAD_DIR = resolve(process.cwd(), ".screenshots/appstore-ipad");
const IPAD_RAW_DIR = resolve(process.cwd(), ".screenshots/appstore-ipad-raw");

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}
const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type Device = "phone" | "desktop";

interface Shot {
  /** Ключ кадра — им выбирают в SCREENSHOTS_ONLY. */
  key: string;
  route: string;
  /** Файл лендинга (public/screenshots/<locale>/…); нет — в набор лендинга не входит. */
  landing?: string;
  /** Место в наборе App Store (1…10); нет — в стор не идёт. Заголовок — STORE_CAPTIONS[key]. */
  store?: number;
  /** Широкий кадр с компьютера вместо телефона (только лендинг). */
  device?: Device;
  /** i18n-ключ: прокрутить к первому элементу с этим текстом (контент ниже фолда). */
  scrollToKey?: string;
  /** i18n-ключ: кликнуть кнопку с этим текстом (раскрыть свёрнутую секцию). */
  clickKey?: string;
  /** Самостоятельный HTML вне app-shell (акт): без ожидания <main>/скелетонов/lang. */
  plain?: boolean;
  /** Снять страницу целиком (для документов), а не только вьюпорт. В сторе не действует: там всегда экран. */
  fullPage?: boolean;
  /** Доп. пауза перед кадром, мс (карта догружает плитки; подсказки ассистента пишет модель). */
  settleMs?: number;
  /**
   * Выбрать первый непустой вариант в первом <select>. Мастер передачи до выбора водителя
   * показывает один пустой список — снимок такого экрана бесполезен.
   */
  pickFirstOption?: boolean;
  /** Подготовка перед кадром: «сейчас» карты или коллеги онлайн в чате. */
  prepare?: "positions" | "chat-online";
  /** Действия на загруженной странице перед кадром (приблизить карту, нажать фильтр). */
  interact?: (page: Page, locale: Locale) => Promise<void>;
  /** iPad (альбом): свой адрес, если нужна открытая карточка рядом со списком (на телефоне — голый список). */
  padRoute?: string;
  /** iPad: свои действия вместо `interact` — раскладка планшета другая (список и карточка рядом). */
  padInteract?: (page: Page, locale: Locale) => Promise<void>;
}

/**
 * Карта: приблизить до района и показать тех, кто стоит. На охвате города место — безымянный
 * значок; вблизи — круг с подписью «имя · число машин», а в списке у стоящей машины написано,
 * ГДЕ она стоит. Это и есть обещание кадра: «Wo steht welcher Wagen — jetzt».
 */
async function kepgeoPlaces(page: Page, locale: Locale, padLayout = false) {
  const size = page.viewportSize();
  if (!size) return;
  // iPad: карта — правая часть экрана (слева меню и список), курсор над серединой карты.
  await page.mouse.move(padLayout ? size.width * 0.66 : size.width / 2, padLayout ? size.height * 0.5 : size.height * 0.26);
  for (let i = 0; i < (padLayout ? KEPGEO_PAD_ZOOM_STEPS : KEPGEO_ZOOM_STEPS); i++) {
    await page.mouse.wheel(0, -260);
    await page.waitForTimeout(600);
  }
  await page
    .getByRole("button", { name: new RegExp(`^\\s*${t(locale, "kgChipParked")}`) })
    .first()
    .click({ timeout: 10_000 });
}
const KEPGEO_ZOOM_STEPS = Number(process.env.SCREENSHOTS_KEPGEO_ZOOM ?? 2);
const KEPGEO_PAD_ZOOM_STEPS = Number(process.env.SCREENSHOTS_KEPGEO_PAD_ZOOM ?? 3);

/** Машина-герой: её карточка, её возврат со схемой и её акт — один сюжет на трёх кадрах. */
const HERO_PLATE = "B-DT 2001";

/**
 * Ассистент: круглая кнопка раскрывает меню «Assistent / Chat», и только второй тап открывает
 * самого ассистента с подсказками. Имена — точные: «Assistent» входит и в подпись круглой
 * кнопки, и нестрогий поиск останавливался на раскрытом меню.
 */
async function openAssistant(page: Page, locale: Locale) {
  await page.getByRole("button", { name: t(locale, "chatLauncher"), exact: true }).click({ timeout: 10_000 });
  await page.getByRole("button", { name: t(locale, "assistTitle"), exact: true }).first().click({ timeout: 10_000 });
}

/**
 * Кадр стора «передача»: возврат машины-героя — причина, схема с отметкой повреждения, пробег
 * с трекера. До 11.11 пятым кадром шёл сам акт — белый лист среди девяти тёмных экранов;
 * владелец: «белое прямо кидается в глаза». Акт остался на лендинге (там он в рамке документа).
 *
 * Причина выбрана и вид переключён на борт с отметкой: пустое «—» и чистый «Vorne» в кадре
 * читаются как незаполненная форма. Прокрутка — строка прошлого акта у верхнего края: под ней
 * помещаются схема, список повреждений и пробег.
 */
function handoverSketch(plate: string) {
  return async (page: Page, locale: Locale) => {
    const driver = page.locator("select").first();
    const value = await driver.locator("option", { hasText: plate }).first().getAttribute("value");
    if (!value) throw new Error(`Мастер возврата: в списке нет водителя с машиной ${plate}`);
    await driver.selectOption(value);
    await page.waitForTimeout(1200);
    await page.locator("select").nth(1).selectOption("reassignment");
    // Вкладки видов — role="tab" с полным именем вида в aria-label.
    await page.getByRole("tab", { name: t(locale, "viewRight"), exact: true }).click({ timeout: 10_000 });
    await page
      .getByText(t(locale, "handoverReasonLabel"), { exact: true })
      .first()
      .evaluate((label) => {
        const main = document.querySelector("main");
        // Блок прошлого акта стоит прямо перед блоком причины.
        const anchor = label.parentElement?.previousElementSibling ?? label.parentElement;
        if (!main || !anchor) return;
        main.scrollTo({ top: main.scrollTop + anchor.getBoundingClientRect().top - main.getBoundingClientRect().top - 12 });
      });
  };
}

/**
 * iPad: прокрутить правую колонку (карточку) вниз на `px`. Плавающая кнопка чата стоит в её правом
 * нижнем углу и без сдвига закрывает значение в строке плана обслуживания.
 */
function padScrollDetail(px: number) {
  return async (page: Page) => {
    await page.evaluate((dy) => {
      const col = Array.from(document.querySelectorAll<HTMLElement>("main, main *, aside *, div")).find((el) => {
        const r = el.getBoundingClientRect();
        const oy = getComputedStyle(el).overflowY;
        return r.left > window.innerWidth * 0.4 && r.width > 400 && (oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 50;
      });
      col?.scrollTo({ top: dy });
    }, px);
  };
}

/** iPad, сотрудники: фото в списке и в шапке карточки догружаются лениво — без паузы кадр выходит с пустыми кружками. */
async function padEmployees(page: Page) {
  await page.waitForTimeout(3500);
}

interface Firm {
  id: string;
  ownerUserId: string;
  timezone: string | null;
}

async function findFirm(): Promise<Firm> {
  const { data: users } = await supabase.auth.admin.listUsers({ perPage: 1000 });
  const owner = users.users.find((u) => u.email === SHOWCASE_OWNER.email);
  if (!owner) throw new Error(`Аккаунт ${SHOWCASE_OWNER.email} не найден — сначала npm run seed:showcase`);
  const { data: heads } = await supabase.from("organizations").select("id, timezone").eq("name", SHOWCASE_COMPANY).is("parent_id", null).eq("is_demo", false);
  const { data: mine } = await supabase
    .from("organization_members")
    .select("organization_id")
    .in("organization_id", (heads ?? []).map((h) => h.id as string))
    .eq("user_id", owner.id)
    .eq("is_owner", true)
    .limit(1)
    .maybeSingle();
  const head = (heads ?? []).find((h) => h.id === mine?.organization_id);
  if (!head) throw new Error(`Фирма «${SHOWCASE_COMPANY}» не найдена — сначала npm run seed:showcase`);
  return { id: head.id as string, ownerUserId: owner.id, timezone: (head.timezone as string | null) ?? null };
}

/** Кадры съёмки. {id} подставляются из базы: фирма каждый раз собирается заново. */
async function resolveShots(firm: Firm): Promise<Shot[]> {
  const vehicleId = async (plate: string) => {
    const { data } = await supabase.from("vehicles").select("id").eq("organization_id", firm.id).eq("plate_number", plate).maybeSingle();
    if (!data) throw new Error(`В витринной фирме нет машины ${plate} — прогони npm run seed:showcase`);
    return data.id as string;
  };
  const employeeId = async (code: string) => {
    const { data } = await supabase.from("employees").select("id").eq("organization_id", firm.id).eq("employee_code", code).maybeSingle();
    return (data?.id as string | undefined) ?? null;
  };

  // Витринный фургон — машина водителя с лицом: карточка, акт и карта говорят об одном человеке.
  const heroVan = await vehicleId(HERO_PLATE);
  // Свежий подписанный акт выдачи витринного фургона: со схемой открытых повреждений.
  const { data: heroAct } = await supabase
    .from("vehicle_handovers")
    .select("id")
    .eq("organization_id", firm.id)
    .eq("vehicle_id", heroVan)
    .eq("status", "submitted")
    .not("to_employee_id", "is", null)
    .order("submitted_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!heroAct) throw new Error("Нет подписанного акта выдачи B-DT 2001 — прогони npm run seed:showcase");

  // Неделю плана считаем ровно так же, как продукт: по поясу организации. UTC-дата давала
  // расхождение на целую неделю в ночь с пятницы на субботу, и доска уезжала на лендинг пустой.
  const today = todayIn(firm.timezone);
  const planWeek = defaultWeek(today, "mon_fri");
  const { count: planCount } = await supabase
    .from("tour_plan_entries")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", firm.id)
    .gte("plan_date", planWeek)
    .lte("plan_date", addDays(planWeek, 4))
    .is("removed_at", null);
  if (!planCount) {
    throw new Error(`В плане туров нет записей на неделю с ${planWeek}: фирма собрана на прошлой неделе — прогони npm run seed:showcase`);
  }

  // Кадр «День» — план дня курьеров FLEX: последний день не позже сегодня, где записаны хотя бы трое.
  const { data: courierRows } = await supabase
    .from("courier_day_entries")
    .select("plan_date")
    .eq("organization_id", firm.id)
    .is("removed_at", null)
    .lte("plan_date", today)
    .order("plan_date", { ascending: false })
    .limit(300);
  const perDay = new Map<string, number>();
  for (const r of courierRows ?? []) perDay.set(r.plan_date as string, (perDay.get(r.plan_date as string) ?? 0) + 1);
  const courierDay = [...perDay].find(([, n]) => n >= 3)?.[0] ?? [...perDay][0]?.[0];
  if (!courierDay) throw new Error("В фирме нет ни одного дня курьеров FLEX — прогони npm run seed:showcase");
  // Кадр «День» подписан на лендинге «Offen — und wer frei ist»: это день недели плана, где
  // одна клетка намеренно открыта (demoLive), а не прошедший день, где все расставлены.
  const openWeekday = demoLive(new Date(), firm.timezone ?? "Europe/Berlin").openWeekday;
  const openDay = openWeekday ? addDays(planWeek, openWeekday - 1) : courierDay;

  const one = async (table: string, order: string, filter?: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
    const q = base(table);
    const { data } = await (filter ? filter(q) : q).order(order, { ascending: false }).limit(1).maybeSingle();
    return (data as { id: string } | null)?.id ?? null;
  };
  const base = (table: string) => supabase.from(table).select("id").eq("organization_id", firm.id);
  // Дело о ДТП: уже заявленное страховой — у него есть фото, подписи и отчёт; свежее
  // «только заведено» на первом экране почти пустое.
  const accident =
    (await one("accidents", "occurred_at", (q) => q.not("insurer_reported_on", "is", null).is("settled_on", null).is("voided_at", null))) ??
    (await one("accidents", "occurred_at"));
  // Инструктаж с полной ведомостью: годовой у водителей (15 подписей), а не вводный для одного стажёра.
  const briefing =
    (await one("staff_briefings", "briefing_date", (q) => q.eq("category", "fahrer_jahresunterweisung"))) ?? (await one("staff_briefings", "briefing_date"));
  // Вещь в работе, с фото и чеком — и не из идущей инвентаризации: у тех карточку занимает
  // плашка «Inventur läuft», а кнопки серые.
  const { data: openCounts } = await supabase.from("inventory_counts").select("id").eq("company_id", firm.id).in("status", ["counting", "review"]).limit(20);
  const counted = new Set<string>();
  for (const c of openCounts ?? []) {
    const { data: lines } = await supabase.from("inventory_count_lines").select("item_id").eq("count_id", c.id as string).limit(1000);
    for (const l of lines ?? []) counted.add(l.item_id as string);
  }
  const { data: pieces } = await supabase
    .from("inventory_items")
    .select("id, name")
    .eq("company_id", firm.id)
    .eq("status", "active")
    .eq("kind", "piece")
    .not("photo_path", "is", null)
    .not("receipt_path", "is", null)
    .order("purchased_on", { ascending: false })
    .limit(200);
  const free = (pieces ?? []).filter((p) => !counted.has(p.id as string));
  // Среди свободных — вещь с самым «читаемым» снимком (оранжевый кейс с надписью узнаётся даже
  // в мелком кадре галереи); иначе первая по списку.
  const item = free.find((p) => /Erste-Hilfe/.test(p.name as string)) ?? free[0] ?? (pieces ?? [])[0] ?? null;
  const birthday = await employeeId("F-02");
  // iPad: рядом со списком открыта карточка Mihai Ionescu (на телефоне это был бы голый список).
  const { data: mihai } = await supabase.from("employees").select("id").eq("organization_id", firm.id).eq("full_name", "Mihai Ionescu").maybeSingle();
  if (!mihai) throw new Error("В витринной фирме нет сотрудника Mihai Ionescu — прогони npm run seed:showcase");
  const month = today.slice(0, 7);
  const prevMonth = `${month.slice(5) === "01" ? Number(month.slice(0, 4)) - 1 : month.slice(0, 4)}-${String(month.slice(5) === "01" ? 12 : Number(month.slice(5)) - 1).padStart(2, "0")}`;

  const shots: Array<Shot | null> = [
    // ── Первый экран и «чем занята фирма» ──
    { key: "fleet", route: "/fleet", landing: "fleet-dashboard.png", store: 1 },
    { key: "kepgeo", route: "/kepgeo", landing: "kepgeo-map.png", store: 2, prepare: "positions", interact: kepgeoPlaces, padInteract: (page, locale) => kepgeoPlaces(page, locale, true), settleMs: 3500 },
    { key: "tourenplanung", route: "/tourenplanung", landing: "tourenplanung.png", store: 3 },
    { key: "tourenplanung-day", route: `/tourenplanung?view=day&date=${openDay}`, landing: "tourenplanung-day.png" },
    { key: "tourenplanung-sheet", route: "/tourenplanung?view=sheet", landing: "tourenplanung-sheet.png" },
    { key: "vehicle", route: `/fleet/${heroVan}`, landing: "vehicle-card.png", store: 4, padInteract: padScrollDetail(180) },
    // Настоящий Übergabeprotokoll: самостоятельный HTML вне app-shell. Только лендинг: в сторе
    // белый лист выбивался из ряда тёмных экранов (см. handoverSketch).
    { key: "handover-report", route: `/fleet/${heroVan}/handover-report/${heroAct.id}`, landing: "handover-report.png", plain: true, fullPage: true },
    { key: "handover", route: "/fleet/handover?mode=return", store: 5, interact: handoverSketch(HERO_PLATE), settleMs: 900 },
    { key: "chat", route: "/chat", landing: "chat.png", store: 6, prepare: "chat-online", settleMs: 2500 },
    { key: "employees", route: "/employees", landing: "employees.png", store: 7, padRoute: `/employees/${mihai.id}`, padInteract: padEmployees },
    // Стор: топливные карты с фильтром «Mehrverbrauch» — подпись кадра обещает «перерасход виден
    // в том же месяце», и на экране именно он (до 11.11 кадр показывал две «зелёные» карты).
    // Лендинг: месяц аудита со сверкой счёта Hoyer (в галерее).
    { key: "fuel", route: "/cards/registry?f=overspend", store: 8 },
    { key: "fuel-audit", route: `/fuel/audit/${prevMonth}`, landing: "fuel-audit.png" },
    { key: "workshop", route: "/workshop/stock", landing: "workshop-stock.png", store: 9 },
    // Открытый ассистент с подсказками (их пишет модель — отсюда пауза).
    { key: "assistant", route: "/fleet", landing: "assistant.png", store: 10, interact: openAssistant, settleMs: 4500 },

    // ── Только лендинг ──
    { key: "team", route: "/settings/team", landing: "team-permissions.png" },
    { key: "marktzugang", route: "/marktzugang", landing: "marktzugang.png" },
    { key: "marktzugang-documents", route: "/marktzugang/documents", landing: "marktzugang-documents.png" },
    { key: "import", route: "/import", landing: "import.png" },
    { key: "cards", route: "/cards/registry", landing: "cards.png" },
    { key: "insurance", route: "/insurance", landing: "insurance.png" },
    // Возврат, а не выдача: занятых машин больше, чем свободных, и экран не пустой.
    { key: "handover-wizard", route: "/fleet/handover?mode=return", landing: "handover.png", pickFirstOption: true },
    { key: "fines", route: "/incidents/fines/by-driver", landing: "fines-drivers.png" },
    accident ? { key: "accident", route: `/incidents/accidents/${accident}`, landing: "accident-file.png", settleMs: 2500 } : null,
    item ? { key: "inventory", route: `/inventory/${item.id}`, landing: "inventory-item.png" } : { key: "inventory", route: "/inventory", landing: "inventory-item.png" },
    { key: "worktime", route: `/worktime?month=${prevMonth}`, landing: "worktime.png" },
    briefing ? { key: "briefing", route: `/compliance-management/briefings/${briefing}`, landing: "briefing.png" } : null,
    { key: "purchases", route: "/workshop/purchases", landing: "workshop-purchases.png" },
    { key: "desktop", route: "/fleet", landing: "desktop-overview.png", device: "desktop", settleMs: 1500 },
    birthday ? { key: "birthday", route: `/employees/${birthday}`, landing: "birthday.png" } : null,
  ];
  return shots.filter((s): s is Shot => s !== null);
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
const GOTO = { waitUntil: "domcontentloaded" as const, timeout: 90_000 };

/** Данные загружены = на странице не осталось скелетонов (.shimmer — только page-skeleton). */
async function waitForData(page: Page) {
  await page.waitForSelector("main", { state: "visible", timeout: 60_000 });
  await page.waitForFunction(() => !document.querySelector(".shimmer"), undefined, { timeout: 60_000 });
  // Небольшая пауза на шрифты/изображения после исчезновения скелетона.
  await page.waitForTimeout(700);
}

/** Контекст браузера под пользователя: сессия, локаль, тёмное оформление, головная площадка. */
async function userContext(
  browser: Browser,
  opts: { email: string; firmId: string; locale: Locale; viewport: { width: number; height: number }; scale: number; ipad?: boolean },
): Promise<BrowserContext> {
  // iPad: UA «Safari на Mac» + мультитач — по ним приложение включает раскладку планшета (data-pad).
  const context = await browser.newContext({
    viewport: opts.viewport,
    deviceScaleFactor: opts.scale,
    ...(opts.ipad ? { userAgent: IPAD_USER_AGENT, hasTouch: true } : {}),
  });
  // Плашки, которых на кадре быть не должно: про cookie и про блокировку уведомлений в браузере.
  await context.addInitScript(() => {
    try {
      localStorage.setItem("kepwise-cookie-ack", "1");
      localStorage.setItem("kw-push-card-dismissed", String(Date.now()));
      // «На экран Домой» в нативном приложении не показывают — прячем и здесь.
      localStorage.setItem("kepwise-pwa-installed", "1");
    } catch {}
  });
  await context.addCookies([
    ...(await sessionCookies({ supabaseUrl: url as string, serviceKey: serviceKey as string, email: opts.email, appUrl: BASE_URL })),
    // Контент локализуется по profiles.locale, корневой <html lang> — по cookie: ставим оба.
    { name: "kepwise-locale", value: opts.locale, url: BASE_URL },
    // Тёмное оформление с чёрным стеклом: и в профиле (его сверяет оболочка), и в куке первой отрисовки.
    { name: "kw-look", value: "dark.black", url: BASE_URL },
    { name: "kepwise-active-org", value: opts.firmId, url: BASE_URL },
  ]);
  return context;
}

/** Точки карты стареют вместе с часами: перед кадром едущие машины снова «полминуты назад». */
async function refreshPositions(firmId: string) {
  const { refreshShowcasePositions } = await import("./showcase/layer");
  await refreshShowcasePositions(supabase, [firmId]);
}

async function shoot(page: Page, locale: Locale, shot: Shot, out: string, fullPage: boolean, expectPad = false) {
  // iPad: пакетный прогон раз отдал кадр со старым содержимым соседнего экрана (раскладка планшета
  // держит оболочку между переходами) — начинаем с пустой страницы, чтобы экран собирался с нуля.
  // Чат — исключение: после пустой страницы его Realtime не подключался («Keine Verbindung», онлайн 1).
  if (expectPad && shot.prepare !== "chat-online") await page.goto("about:blank");
  await page.goto(`${BASE_URL}${shot.route}`, GOTO);
  // Значок дев-режима Next.js («N» слева внизу) — не часть продукта, прячем.
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  if (shot.plain) {
    // Акт — самостоятельный HTML: без app-shell, скелетонов и <html lang>. Плавающие кнопки
    // онлайн-просмотра (.noprint) — не часть документа: при печати они тоже скрыты.
    await page.addStyleTag({ content: ".noprint{display:none!important}" });
    await page.waitForLoadState("load");
    await page.waitForTimeout(800);
  } else {
    // Локаль применилась? Корневой layout ставит <html lang> из profiles.locale.
    await page.waitForFunction((l) => document.documentElement.lang === l, locale, { timeout: 20_000 });
    await waitForData(page);
  }
  // iPad без раскладки планшета — телефонный кадр под видом планшетного: лучше упасть.
  if (expectPad && !(await page.evaluate(() => document.documentElement.hasAttribute("data-pad")))) {
    throw new Error(`Кадр «${shot.key}»: на <html> нет data-pad — раскладка планшета не включилась (UA/мультитач контекста iPad)`);
  }
  if (shot.pickFirstOption) {
    const select = page.locator("select").first();
    const value = await select.locator("option").nth(1).getAttribute("value");
    if (value) {
      await select.selectOption(value);
      await page.waitForTimeout(1200);
    }
  }
  if (shot.clickKey) {
    await page.getByRole("button", { name: t(locale, shot.clickKey) }).first().click({ timeout: 10_000 });
  }
  if (shot.scrollToKey) {
    await page.getByText(t(locale, shot.scrollToKey)).first().scrollIntoViewIfNeeded({ timeout: 10_000 });
  }
  if (shot.interact) {
    // Карте нужно время дорисовать плитки и метки до того, как её трогать.
    await page.waitForTimeout(2500);
    await shot.interact(page, locale);
  }
  if (shot.settleMs || shot.clickKey || shot.scrollToKey) await page.waitForTimeout(shot.settleMs ?? 300);
  // Фото водителей и вещей догружаются лениво: кадр с пустыми кружками вместо лиц — брак.
  await page
    // Ленивые картинки ниже экрана не грузятся вовсе — ждать их значит терять по 8 секунд на кадр.
    .waitForFunction(
      () =>
        Array.from(document.images).every((img) => {
          const box = img.getBoundingClientRect();
          const onScreen = box.bottom > 0 && box.top < window.innerHeight && box.width > 0;
          return !onScreen || (img.complete && (img.naturalWidth > 0 || !img.currentSrc));
        }),
      undefined,
      { timeout: 8000 },
    )
    .catch(() => undefined);
  await page.screenshot({ path: out, fullPage });
}

const pad = (n: number) => String(n).padStart(2, "0");

async function main() {
  await assertServerUp();
  const firm = await findFirm();
  const allShots = await resolveShots(firm);
  const only = process.env.SCREENSHOTS_ONLY?.split(",").map((s) => s.trim());
  // SCREENSHOTS_SKIP=chat — всё, кроме названного. Чат показывает переписку СЕГОДНЯШНЕГО дня,
  // и реплика попадает в ленту, когда её время наступило: до ~15:00 кадр чата неполный, ночью
  // пустой. Снимаешь утром или ночью — оставь вчерашний кадр чата, остальное переснимется.
  const skip = process.env.SCREENSHOTS_SKIP?.split(",").map((s) => s.trim()) ?? [];
  const shots = (only ? allShots.filter((s) => only.includes(s.key)) : allShots.filter((s) => s.key !== "birthday")).filter(
    (s) => !skip.includes(s.key),
  );
  if (!shots.length) throw new Error(`SCREENSHOTS_ONLY не совпал ни с одним кадром: ${allShots.map((s) => s.key).join(",")}`);

  const requested = process.env.SCREENSHOTS_LOCALES?.split(",").map((s) => s.trim());
  const locales = requested ? LOCALES.filter((l) => requested.includes(l)) : LOCALES;
  if (!locales.length) throw new Error(`SCREENSHOTS_LOCALES не совпал ни с одной из локалей: ${LOCALES.join(",")}`);

  const sets = (process.env.SCREENSHOTS_SETS ?? "landing,store").split(",").map((s) => s.trim());
  const doLanding = sets.includes("landing");
  const doStore = sets.includes("store");
  const doIpad = sets.includes("ipad");

  // Места на карте приложение спрашивает у провайдера — на время съёмки отвечает подставной.
  const mock = await startMockKepgeo().catch((e) => {
    console.warn("Подставной KEPgeo не поднялся (порт занят?) — карта выйдет без мест:", e instanceof Error ? e.message : e);
    return null;
  });
  const browser = await chromium.launch();
  let made = 0;
  try {
    for (const locale of locales) {
      const { error } = await supabase.from("profiles").update({ locale, theme: "dark", ui_style: "liquid_black" }).eq("id", firm.ownerUserId);
      if (error) throw error;

      const phone = await userContext(browser, { email: SHOWCASE_OWNER.email, firmId: firm.id, locale, viewport: { width: 390, height: 844 }, scale: 2 });
      const store = doStore
        ? await userContext(browser, { email: SHOWCASE_OWNER.email, firmId: firm.id, locale, viewport: STORE_VIEWPORT, scale: STORE_SCALE })
        : null;
      const ipad = doIpad
        ? await userContext(browser, { email: SHOWCASE_OWNER.email, firmId: firm.id, locale, viewport: IPAD_VIEWPORT, scale: IPAD_SCALE, ipad: true })
        : null;
      // Мультитач у Chromium задаётся только через CDP; подмена navigator.maxTouchPoints из init-скрипта не срабатывает.
      const ipadPage = ipad ? await ipad.newPage() : null;
      if (ipad && ipadPage) {
        const cdp = await ipad.newCDPSession(ipadPage);
        await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      }
      const desktop = shots.some((s) => s.device === "desktop")
        ? await userContext(browser, { email: SHOWCASE_OWNER.email, firmId: firm.id, locale, viewport: { width: 1440, height: 900 }, scale: 2 })
        : null;
      const pages = { phone: await phone.newPage(), store: store ? await store.newPage() : null, desktop: desktop ? await desktop.newPage() : null };

      // Коллеги онлайн: счётчик в шапке чата живой (Realtime), строкой в базе его не поставить.
      let colleagues: BrowserContext[] = [];
      const colleaguesOnline = async () => {
        if (colleagues.length) return;
        colleagues = await Promise.all(
          SHOWCASE_ACCOUNTS.slice(0, 5).map((a) => userContext(browser, { email: a.email, firmId: firm.id, locale: "de", viewport: { width: 390, height: 844 }, scale: 1 })),
        );
        await Promise.all(
          colleagues.map(async (c) => {
            const p = await c.newPage();
            await p.goto(`${BASE_URL}/chat`, GOTO);
          }),
        );
        await pages.phone.waitForTimeout(3500);
      };

      const landingDir = resolve(LANDING_DIR, locale);
      const rawDir = resolve(STORE_RAW_DIR, locale);
      const storeDir = resolve(STORE_DIR, locale);
      const ipadRawDir = resolve(IPAD_RAW_DIR, locale);
      const ipadDir = resolve(IPAD_DIR, locale);
      for (const d of [landingDir, rawDir, storeDir, ...(doIpad ? [ipadRawDir, ipadDir] : [])]) mkdirSync(d, { recursive: true });

      for (const shot of shots) {
        if (shot.prepare === "positions") await refreshPositions(firm.id);
        if (shot.prepare === "chat-online") await colleaguesOnline();
        if (doLanding && shot.landing) {
          const page = shot.device === "desktop" ? pages.desktop : pages.phone;
          if (page) {
            await shoot(page, locale, shot, resolve(landingDir, shot.landing), shot.fullPage ?? false);
            made++;
          }
        }
        if (doStore && shot.store && pages.store) {
          if (shot.prepare === "positions") await refreshPositions(firm.id);
          const raw = resolve(rawDir, `${pad(shot.store)}-${shot.key}.png`);
          await shoot(pages.store, locale, shot, raw, false);
          const caption = STORE_CAPTIONS[shot.key]?.[locale];
          if (!caption) throw new Error(`Нет заголовка стора для кадра «${shot.key}» (${locale}) — scripts/showcase/store.ts`);
          await composeStoreFrame(browser, { screenPng: raw, caption, outJpeg: resolve(storeDir, `${pad(shot.store)}-${shot.key}.jpg`) });
          made++;
        }
        if (doIpad && shot.store && ipadPage) {
          if (shot.prepare === "positions") await refreshPositions(firm.id);
          const raw = resolve(ipadRawDir, `${pad(shot.store)}-${shot.key}.png`);
          await shoot(ipadPage, locale, { ...shot, route: shot.padRoute ?? shot.route, interact: shot.padInteract ?? shot.interact }, raw, false, true);
          const caption = STORE_CAPTIONS[shot.key]?.[locale];
          if (!caption) throw new Error(`Нет заголовка стора для кадра «${shot.key}» (${locale}) — scripts/showcase/store.ts`);
          await composeIpadFrame(browser, { screenPng: raw, caption, outJpeg: resolve(ipadDir, `${pad(shot.store)}-${shot.key}.jpg`) });
          made++;
        }
      }
      for (const c of [phone, store, ipad, desktop, ...colleagues]) await c?.close();
      console.log(`✓ ${locale}: ${shots.length} кадров`);
    }
  } finally {
    await browser.close();
    await mock?.close();
    // Локаль владельца — обратно в немецкую: фирму открывают и руками.
    await supabase.from("profiles").update({ locale: "de" }).eq("id", firm.ownerUserId);
  }

  if (doLanding) {
    // Dev-оптимизатор next/image кэширует старые версии перезаписанных PNG и отдаёт их
    // лендингу как ни в чём не бывало — чистим его кэш после каждой пересъёмки.
    rmSync(resolve(process.cwd(), ".next/cache/images"), { recursive: true, force: true });
    // Cache-buster: версия пересъёмки попадает в URL картинок лендинга (?v=…).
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
  }
  console.log(`\nГотово: ${locales.length} локалей, файлов ${made}.`);
  if (doStore) console.log(`App Store: ${STORE_DIR}/<locale>/NN-имя.jpg (1206×2622, JPEG)`);
  if (doIpad) console.log(`App Store iPad: ${IPAD_DIR}/<locale>/NN-имя.jpg (2752×2064, JPEG)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
