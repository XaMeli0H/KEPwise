// src/lib/demo/seed.ts — наполнение публичного демо «KEPwise Demo» (212, заказ владельца 29.09).
//
// Зачем: посетитель входит кнопкой «Демо» на /login и видит живую фирму — год истории
// назад и планы вперёд, какой бы ни был день. Каждую ночь ночной сброс строит новую
// компанию рядом и засевает её этой функцией (reset.ts), поэтому все даты считаются от
// `now` в поясе Europe/Berlin: через месяц витрина выглядит так же, как сегодня.
//
// Этот файл — ОСНОВА: спокойная фирма с годом истории. Поверх неё ночной сброс кладёт
// людей с входом и лицом (year/team.ts) и части «год работы» (year/*): объём как после года
// в программе, все статусы каждого раздела, заполненные карточки. Заказ владельца 10.11:
// «три штрафа, все оплачены» человек читает как «тут нечего вести».
//
// Решения владельца, которые держит основа:
//   * основа ничего красного сама не заводит — «плохие» статусы (просрочено, не оплачено,
//     ниже минимума) кладут части year/, осознанным меньшинством. Прежнее правило 29.09
//     «в демо ничего красного» снято 10.11; потолки ленты напоминаний сторожит qa:demo;
//   * «рабочий день» (live.ts): двое в отпуске, один на больничном, одна клетка плана
//     недели намеренно открыта — экран должен показывать, что есть что решать;
//   * владелец — человек с именем и карточкой сотрудника (constants.ts), а не «Max
//     Mustermann»: та же фирма снимается на кадры лендинга и App Store;
//   * без подключённой телематики и без секретов организации — ночью сервер не ходит от
//     имени демо к провайдерам;
//   * посетитель — не владелец: все модули на запись, кроме «Команды» и KEPgeo; он
//     же ответственный за каждую область, чтобы напоминания приходили именно ему.
//
// Что покрыто: люди и анкеты, туры и Tourenplanung, машины с журналом пробега и
// закреплений за 13 месяцев, обходы, задачи, рекламации, акты, мастерская (склад и
// оборудование, ремонты — прямыми вставками служебного ключа: функции repair_* ему недоступны),
// топливные карты, ДТП и штрафы, страховки, отпуска, инструктажи, Marktzugang, чат —
// и топливо по Hoyer (seed-fuel.ts): станции, договорные цены, год выписок Umsatzliste,
// счёт PDF за последнюю закрытую половину, сведённый в ноль, аудит с живым набором находок
// (решённые в закрытых месяцах, 2–4 открытые в последних; решение 10.11) и картами во всех
// состояниях (срок истекает, заблокирована, утеряна с заменой, перерасход);
// плюс ручные отметки E/W/S листа «Использование машин».
//
// Работает внутри функции Vercel: без fs/dotenv/process.exit, клиент приходит
// параметром. Однородные строки — пачками (PostgREST в пакетной вставке подставляет
// NULL вместо умолчания там, где ключа нет, — AGENTS.md), разнородные — раздельно.
// Проверка результата — `npm run qa:demo` (тот же движок напоминаний, что у приложения).
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { WHATS_NEW_VERSION } from "@/lib/whats-new";
import { defaultWeek, weekday } from "@/lib/tourenplanung/week";
import { todayIn } from "@/lib/i18n/datetime";
import { addDaysIso, addMonthsClamped, daysBetween } from "@/lib/marktzugang/dates";
import { germanTitle, variantForJobRole } from "@/lib/briefings/template-library";
import { holidaysBetween } from "@/lib/scheduling/holidays";
import { addWorkingDays } from "@/lib/scheduling/working-days";
import { COMPLAINT_WORKING_DAYS, endOfDayIn } from "@/lib/complaints/deadline";
import { anchorForShown } from "@/lib/scheduling/vacation-ledger";
import { MODULE_KEYS, RESPONSIBILITY_CATEGORIES } from "@/types/database";
import type { BriefingCategory, JobRole } from "@/types/database";
import { readAll } from "@/lib/supabase/paged";
import { buildDemoRepairRows, DEMO_REPAIR_PLAN } from "@/lib/workshop/demo-repair-rows";
import { compatModel } from "@/lib/workshop/seed-shapes";
import { uploadSignatures } from "./signatures";
import { seedDemoAccidentCase } from "./seed-accident-case";
import { seedDemoFuel, type SeedDemoFuelSummary } from "./seed-fuel";
import { DEMO_OWNER_CODE, DEMO_OWNER_NAME } from "./constants";
import { demoLive } from "./live";

export const DEMO_TIMEZONE = "Europe/Berlin";

export interface SeedDemoOptions {
  companyId: string;
  depotId: string;
  /** Площадка без посетителя (240): её инвентарь посетителю не виден. */
  hiddenDepotId: string;
  visitorUserId: string;
  ownerUserId: string;
  now: Date;
  /** Свои имена вместо состава по умолчанию — фирма для съёмки (scripts/seed-showcase.ts). */
  cast?: DemoCast;
  /** «Рабочий день»: кто сегодня отсутствует и какой день плана открыт; по умолчанию — live.ts. */
  live?: DemoLive;
}

/**
 * Сегодняшние отсутствия и одна открытая клетка плана. «0 Urlaub, 0 Krank» и идеально закрытая
 * неделя читаются как фирма, в которой никто не работает (заказ владельца 10.11); по
 * умолчанию — `demoLive` (live.ts).
 *
 * Отсутствия заводятся здесь, а не поверх засева: план туров, остаток отпуска и раскладка
 * заправок считаются из них же — добавленные после разошлись бы с доской.
 */
export interface DemoLive {
  /** Коды водителей в отпуске: с пятницы перед неделей плана на две недели. */
  vacationNow?: string[];
  /** Коды водителей на больничном: со вчера (или с понедельника плана) до четверга. */
  sickNow?: string[];
  /**
   * День недели плана (1 = пн … 5 = пт), где ОДНА дыра остаётся без замены: красная клетка,
   * и рядом свободный FLEX — экран отвечает «кем закрыть».
   */
  openWeekday?: number;
}

/**
 * Свои имена вместо состава по умолчанию. Фирма для съёмки отдаёт аккаунт «посетителя»
 * диспетчеру; остальное у неё общее с публичным демо.
 */
export interface DemoCast {
  /** Владелец: профиль, подписи выдающего в актах, ведущий инструктажей, Geschäftsführer в Marktzugang. */
  ownerName?: string;
  /** Профиль аккаунта «посетителя» (в витринной фирме это обычный сотрудник офиса). */
  visitorName?: string;
  /** Ровно столько же имён, сколько в составе по умолчанию: первые 12 — Stammfahrer, последние трое — FLEX. */
  drivers?: string[];
  intern?: string;
  /** Имена офиса в порядке ролей по умолчанию: диспетчер, мастер, бухгалтер. */
  office?: string[];
  /**
   * Табельный номер владельца. Владелец — ещё и сотрудник (Geschäftsführung), как в настоящей
   * фирме: фото для чата и «Команды» живёт в карточке сотрудника. Заводится здесь, а не
   * поверх засева: тогда он сразу в инструктажах, отпусках и приёме, и экран инструктажей
   * не краснеет «1 Mitarbeiter ohne Unterweisung».
   */
  ownerCode?: string;
}

/** Что засеяно — для отчёта qa:demo и журнала крона. */
export interface SeedDemoSummary {
  yellowPlanned: string[];
  /** Дни тура без водителя и без замены (все FLEX заняты) — должно быть 0. */
  openTourDays: number;
  /** Топливо по выписке и счёту Hoyer: объёмы и итог аудита (открытых находок — 0). */
  fuel: SeedDemoFuelSummary;
  /** false — ремонты демо не легли (сбой проглочен, чтобы не ронять ночной сброс). */
  repairsSeeded: boolean;
}

/**
 * Разделы, закрытые посетителю демо: «Команда» (приглашения, роли), живая карта
 * KEPgeo и настройки самой компании. Локацию, созданную посетителем, ночной сброс
 * не видел бы (она не is_demo), и старое демо с данными прошлых гостей переживало
 * бы сброс (QA 30.09); имя фирмы, телематика с чужими ключами и счёт — туда же.
 */
const DEMO_CLOSED_MODULES = new Set(["team", "kepgeo", "depots", "telematics", "billing", "org"]);

/** Права посетителя: всё на запись, кроме закрытых разделов; «Ответственные» — только смотреть. */
export function demoVisitorAccess(): Record<string, string> {
  const access: Record<string, string> = {};
  for (const key of MODULE_KEYS) {
    if (DEMO_CLOSED_MODULES.has(key)) continue;
    access[key] = key === "responsibilities" ? "view" : "edit";
  }
  // «ai» не ставим: отсутствие ключа = ИИ разрешён (инвертированная семантика).
  access.ai_usage = "view";
  return access;
}

type Admin = SupabaseClient;
type Row = Record<string, unknown>;

class SeedError extends Error {}

async function must<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new SeedError(`${what}: ${error.message}`);
  return data;
}

async function insert(admin: Admin, table: string, rows: Row[], what = table): Promise<void> {
  if (!rows.length) return;
  // Пачки по 500: запрос остаётся небольшим и на удалённой базе.
  for (let i = 0; i < rows.length; i += 500) {
    await must(admin.from(table).insert(rows.slice(i, i + 500)), `${what} insert`);
  }
}

/** Параллельно, но не больше `limit` запросов разом. */
async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

// ── Люди, машины, туры ───────────────────────────────────────────────────────

// 15 водителей: румынские / турецкие / польские / русские имена — как в реальном
// составе KEP-субподрядчика. Первые 12 — Stammfahrer туров T1…T12, последние трое — FLEX.
const DRIVERS = [
  "Mihai Ionescu",
  "Elif Şahin",
  "Vasile Munteanu",
  "Emre Yılmaz",
  "Mehmet Kaya",
  "Burak Demir",
  "Piotr Kowalski",
  "Marek Nowak",
  "Tomasz Wiśniewski",
  "Dmitri Sokolov",
  "Sergej Volkov",
  "Alexej Orlov",
  "Ionuț Stan",
  "Minh Nguyen",
  "Lucian Marin",
];
const STAMM_COUNT = 12;
const INTERN_NAME = "Nicolae Radu";
const OFFICE: Array<{ name: string; role: JobRole }> = [
  { name: "Katharina Beck", role: "dispatcher" },
  { name: "Stefan Richter", role: "mechanic" },
  { name: "Olena Kravets", role: "accountant" },
];
// Четвёртый на площадке — FLEX: закрывает отпуска своих, иначе доска Potsdam краснела бы.
const DEPOT_DRIVERS = ["Adrian Toma", "Lukas Fischer", "Yusuf Aydın", "Jan Becker"];
// Три кассы на весь штат: на каждую в Marktzugang лежит свежая Unbedenklichkeitsbescheinigung.
const KASSEN = ["AOK Nordost", "TK", "Barmer"];
// По порядку DRIVERS → стажёр → OFFICE. Права и имя — одна история: Elif Şahin и Minh Nguyen
// выросли в Германии (в анкете гражданство DE), а до 11.11 носили «RO» и «PL» прежних имён списка.
const LICENCE = ["RO", "DE", "RO", "TR", "TR", "TR", "PL", "PL", "PL", "DE", "DE", "DE", "RO", "DE", "RO", "RO", "DE", "DE", "UA"];

// kmLeft > 2000 у всех: ТО «скоро» (≤ 2000 км) на демо не показываем — жёлтое уже есть.
export const VANS: Array<{
  make: string;
  model: string;
  year: number;
  fuel: "diesel" | "electric";
  kmLeft: number;
  tuvInDays: number;
  status: "active" | "at_base" | "in_maintenance";
  ownership: "own" | "leasing";
}> = [
  { make: "Mercedes-Benz", model: "Sprinter", year: 2022, fuel: "diesel", kmLeft: 9800, tuvInDays: 420, status: "active", ownership: "leasing" },
  { make: "Ford", model: "Transit", year: 2021, fuel: "diesel", kmLeft: 3900, tuvInDays: 300, status: "active", ownership: "own" },
  { make: "Volkswagen", model: "Crafter", year: 2019, fuel: "diesel", kmLeft: 6200, tuvInDays: 240, status: "active", ownership: "own" },
  { make: "Fiat", model: "Ducato", year: 2023, fuel: "diesel", kmLeft: 12400, tuvInDays: 540, status: "in_maintenance", ownership: "leasing" },
  { make: "Renault", model: "Master", year: 2020, fuel: "diesel", kmLeft: 2900, tuvInDays: 95, status: "active", ownership: "own" },
  { make: "Mercedes-Benz", model: "eSprinter", year: 2024, fuel: "electric", kmLeft: 7600, tuvInDays: 610, status: "active", ownership: "leasing" },
  { make: "Ford", model: "Transit", year: 2022, fuel: "diesel", kmLeft: 5400, tuvInDays: 380, status: "active", ownership: "leasing" },
  { make: "Volkswagen", model: "Crafter", year: 2021, fuel: "diesel", kmLeft: 4100, tuvInDays: 260, status: "active", ownership: "own" },
  { make: "Opel", model: "Movano", year: 2023, fuel: "diesel", kmLeft: 8700, tuvInDays: 470, status: "active", ownership: "leasing" },
  { make: "Peugeot", model: "Boxer", year: 2022, fuel: "diesel", kmLeft: 3300, tuvInDays: 350, status: "active", ownership: "own" },
  { make: "Citroën", model: "Jumper", year: 2021, fuel: "diesel", kmLeft: 5600, tuvInDays: 190, status: "active", ownership: "own" },
  { make: "Mercedes-Benz", model: "eSprinter", year: 2025, fuel: "electric", kmLeft: 13900, tuvInDays: 690, status: "at_base", ownership: "leasing" },
];
const DEPOT_VANS = [
  { make: "Ford", model: "Transit", year: 2021, kmLeft: 6100, tuvInDays: 330 },
  { make: "Mercedes-Benz", model: "Sprinter", year: 2022, kmLeft: 8400, tuvInDays: 450 },
  { make: "Fiat", model: "Ducato", year: 2023, kmLeft: 11000, tuvInDays: 580 },
];

// ── Подписи — src/lib/demo/signatures.ts (общие с витринным ДТП) ──────────────

// ── Главная функция ──────────────────────────────────────────────────────────

/**
 * Склад демо-мастерской. Вынесен на уровень модуля, чтобы тест мог проверить, что запчасти
 * демо-ремонтов подходят своим машинам по правилу приложения (`itemFitsVehicle`).
 */
const SPRINTER = compatModel("Mercedes-Benz", "Sprinter");
const CRAFTER = compatModel("Volkswagen", "Crafter");
const TRANSIT = compatModel("Ford", "Transit");
const DUCATO = compatModel("Fiat", "Ducato");
export const DEMO_WORKSHOP_CATALOG = [
  { name: "Sommerreifen 235/65 R16C", category: "tires", unit: "pcs", min: 8, models: [SPRINTER, CRAFTER], part: "SR-23565", stock: 14, price: 118.5 },
  { name: "Winterreifen 235/65 R16C", category: "tires", unit: "pcs", min: 8, models: [SPRINTER, CRAFTER], part: "WR-23565", stock: 12, price: 132 },
  { name: "Sommerreifen 215/75 R16C", category: "tires", unit: "pcs", min: 4, models: [TRANSIT], part: "SR-21575", stock: 8, price: 104 },
  { name: "Bremsbeläge vorn (Sprinter)", category: "brakes", unit: "set", min: 3, models: [SPRINTER], part: "BB-SPR-V", stock: 5, price: 58.9 },
  { name: "Bremsbeläge hinten (Sprinter)", category: "brakes", unit: "set", min: 2, models: [SPRINTER], part: "BB-SPR-H", stock: 4, price: 52.4 },
  { name: "Bremsscheiben vorn", category: "brakes", unit: "set", min: 2, models: [SPRINTER, CRAFTER], part: "BS-SPR-V", stock: 3, price: 96 },
  { name: "Motoröl 5W-30", category: "fluids", unit: "liter", min: 20, models: [], part: "OIL-5W30", stock: 32, price: 6.8 },
  { name: "AdBlue", category: "fluids", unit: "liter", min: 30, models: [], part: "ADBLUE", stock: 45, price: 0.9 },
  { name: "Kühlflüssigkeit G12", category: "fluids", unit: "liter", min: 10, models: [], part: "COOL-G12", stock: 14, price: 4.2 },
  { name: "Ölfilter (Sprinter/Crafter)", category: "filters", unit: "pcs", min: 5, models: [SPRINTER, CRAFTER], part: "OF-100", stock: 9, price: 9.5 },
  { name: "Luftfilter (Sprinter)", category: "filters", unit: "pcs", min: 3, models: [SPRINTER], part: "LF-310", stock: 5, price: 14.3 },
  { name: "Innenraumfilter", category: "filters", unit: "pcs", min: 4, models: [SPRINTER, CRAFTER], part: "IF-450", stock: 7, price: 11.2 },
  { name: "Scheibenwischer 60 cm", category: "other", unit: "pcs", min: 6, models: [], part: "SW-60", stock: 10, price: 7.2 },
  { name: "Glühlampen H7", category: "electrical", unit: "pcs", min: 10, models: [], part: "H7-12V", stock: 16, price: 3.1 },
  { name: "Bremsenreiniger 500 ml", category: "other", unit: "pcs", min: 6, models: [], part: "BR-500", stock: 9, price: 3.6 },
  { name: "Keilrippenriemen", category: "engine", unit: "pcs", min: 2, models: [SPRINTER, CRAFTER], part: "KRR-6PK", stock: 3, price: 28.5 },
  // Под ремонт Ducato в мастерской: без позиции по этой модели пришлось бы ставить чужую деталь.
  { name: "Kupplungssatz (Ducato)", category: "other", unit: "set", min: 1, models: [DUCATO], part: "KS-DUC", stock: 2, price: 312 },
];

export async function seedDemoCompany(admin: Admin, opts: SeedDemoOptions): Promise<SeedDemoSummary> {
  const { companyId, depotId, hiddenDepotId, visitorUserId, ownerUserId, now } = opts;
  const today = todayIn(DEMO_TIMEZONE, now);
  const D = (n: number) => addDaysIso(today, n);
  const year = Number(today.slice(0, 4));
  /** Момент дня `n` (UTC-час 6–15 — в Берлине тот же календарный день). */
  const T = (n: number, hourUtc = 8) => `${D(n)}T${String(hourUtc).padStart(2, "0")}:00:00Z`;
  const nowIso = now.toISOString();
  /** Момент «x часов назад» — для записей сегодняшнего дня, которые уже случились. */
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
  const yellowPlanned: string[] = [];

  // Состав: по умолчанию — публичное демо; витринная фирма подставляет свои имена.
  const cast = opts.cast ?? {};
  if (cast.drivers && cast.drivers.length !== DRIVERS.length) {
    throw new SeedError(`cast.drivers: нужно ${DRIVERS.length} имён, пришло ${cast.drivers.length}`);
  }
  const ownerName = cast.ownerName ?? DEMO_OWNER_NAME;
  const ownerCode = cast.ownerCode ?? DEMO_OWNER_CODE;
  // «Рабочий день»: по умолчанию двое в отпуске, один на больничном, одна клетка плана открыта.
  const live = opts.live ?? demoLive(now, DEMO_TIMEZONE);
  const visitorName = cast.visitorName ?? "Demo Besucher";
  const driverNames = cast.drivers ?? DRIVERS;
  const internName = cast.intern ?? INTERN_NAME;
  const office = OFFICE.map((o, i) => ({ ...o, name: cast.office?.[i] ?? o.name }));
  // «Фамилия, Имя» — так контактное лицо пишут в формуляре BNetzA.
  const ownerContactName = ownerName.includes(" ")
    ? `${ownerName.slice(ownerName.lastIndexOf(" ") + 1)}, ${ownerName.slice(0, ownerName.lastIndexOf(" "))}`
    : ownerName;

  // ── Организации: реквизиты, площадки, AVV ──
  await must(
    admin
      .from("organizations")
      .update({
        location_name: "Berlin-Spandau",
        carrier: "GLS",
        vehicle_limit: 30,
        vacation_week: "mon_fri",
        federal_state: "BE",
        gemeinde: "Berlin",
        site_street: "Gewerbestraße 8",
        site_postal_code: "13597",
        site_city: "Berlin",
        avv_accepted_at: nowIso,
        avv_accepted_by: ownerUserId,
      })
      .eq("id", companyId),
    "company settings",
  );
  await must(
    admin
      .from("organizations")
      .update({
        carrier: "GLS",
        vehicle_limit: 10,
        vacation_week: "mon_fri",
        federal_state: "BB",
        gemeinde: "Potsdam",
        site_street: "Am Havelufer 3",
        site_postal_code: "14469",
        site_city: "Potsdam",
        avv_accepted_at: nowIso,
        avv_accepted_by: ownerUserId,
      })
      .eq("id", depotId),
    "depot settings",
  );

  // ── Профили и участники ──
  await must(
    admin.from("profiles").upsert([
      { id: visitorUserId, full_name: visitorName, locale: "de", whats_new_seen: WHATS_NEW_VERSION },
      { id: ownerUserId, full_name: ownerName, locale: "de", whats_new_seen: WHATS_NEW_VERSION },
    ]),
    "profiles",
  );
  const visitorMember = { company: randomUUID(), depot: randomUUID() };
  const access = demoVisitorAccess();
  const memberRows: Row[] = [];
  for (const [orgId, visitorMemberId] of [
    [companyId, visitorMember.company],
    [depotId, visitorMember.depot],
  ] as const) {
    memberRows.push(
      { id: randomUUID(), organization_id: orgId, user_id: ownerUserId, is_owner: true, module_access: {}, is_active: true },
      { id: visitorMemberId, organization_id: orgId, user_id: visitorUserId, is_owner: false, module_access: access, is_active: true },
    );
  }
  // «Cottbus» — только владелец: посетитель там не член, её инвентарь ему не виден.
  memberRows.push({ id: randomUUID(), organization_id: hiddenDepotId, user_id: ownerUserId, is_owner: true, module_access: {}, is_active: true });
  await insert(admin, "organization_members", memberRows, "members");
  // Посетитель отвечает за каждую область: напоминания уходят ему, а не заглушке-владельцу.
  await insert(
    admin,
    "org_responsibilities",
    [companyId, depotId].flatMap((orgId) =>
      RESPONSIBILITY_CATEGORIES.map((category) => ({
        organization_id: orgId,
        category,
        member_id: orgId === companyId ? visitorMember.company : visitorMember.depot,
      })),
    ),
    "responsibilities",
  );

  // ── Сотрудники ──
  const onboardingKeys = async (orgId: string) =>
    (
      (await must(
        admin
          .from("onboarding_items")
          .select("key, sort_order")
          .eq("organization_id", orgId)
          .eq("is_active", true)
          .order("sort_order")
          .limit(200),
        "onboarding items",
      )) as { key: string }[]
    ).map((r) => r.key);
  const [companyKeys, depotKeys] = await Promise.all([onboardingKeys(companyId), onboardingKeys(depotId)]);
  const marks = (keys: string[], startBack: number) =>
    Object.fromEntries(keys.map((k, i) => [k, { at: T(-startBack + Math.min(i, startBack - 1), 9), by: ownerUserId }]));

  // Годовщина работы «сегодня» включила бы праздничную плашку над каждым экраном.
  const safeBack = (n: number) => {
    let x = n;
    while (x % 365 <= 3 || x % 365 >= 361) x += 5;
    return x;
  };
  // Дни рождения — не ближе трёх недель: окно напоминания 7 дней и плашка «сегодня».
  const BDAY_OFFSETS = [23, 41, 58, 77, 95, 113, 131, 149, 167, 185, 203, 221, 239, 257, 275, 293, 311, 329, 347, 36, 64, 90];
  const birthDate = (i: number) => {
    const md = D(BDAY_OFFSETS[i % BDAY_OFFSETS.length]).slice(5);
    return `${year - (27 + ((i * 7) % 22))}-${md === "02-29" ? "02-28" : md}`;
  };
  const taxId = (i: number) => String(23_456_789_012 + i * 1_111).slice(0, 11);
  const svNumber = (i: number, birth: string, name: string) =>
    `${String(12 + (i % 8)).padStart(2, "0")}${birth.slice(8, 10)}${birth.slice(5, 7)}${birth.slice(2, 4)}${name.slice(-1).toUpperCase().replace(/[^A-Z]/, "M")}${String(100 + i).slice(0, 3)}`;
  const ibanDe = (blz: string, konto: string) => {
    const body = `${blz}${konto}131400`;
    let rem = 0;
    for (const ch of body) rem = (rem * 10 + Number(ch)) % 97;
    return `DE${String(98 - rem).padStart(2, "0")}${blz}${konto}`;
  };

  type Person = { id: string; org: string; code: string; name: string; role: JobRole; since: string | null; flex: boolean };
  const people: Person[] = [];
  const employeeRow = (p: Person, i: number, over: Row) => {
    const birth = birthDate(i);
    return {
      id: p.id,
      organization_id: p.org,
      full_name: p.name,
      employee_code: p.code,
      job_role: p.role,
      employment_type: "full_time",
      employed_since: p.since,
      internship_started_on: null as string | null,
      birth_date: birth,
      is_flex: p.flex,
      phone: `+49 170 ${String(2_400_100 + i * 137).slice(0, 7)}`,
      // Адрес тремя полями (215); старая колонка `address` больше не пишется.
      address_street: `${["Hansastr.", "Lindenweg", "Am Speicher", "Gartenstr.", "Ruhlebener Str."][i % 5]} ${4 + i}`,
      address_postal_code: `1${String(2345 + i * 7).slice(0, 4)}`,
      address_city: "Berlin",
      tax_id: taxId(i),
      social_security_number: svNumber(i, birth, p.name),
      health_insurance: KASSEN[i % KASSEN.length],
      iban: ibanDe(String(10_010_010 + i * 11), String(2_400_000_000 + i * 137_711)),
      children_count: i % 3,
      licence_categories: p.role === "driver" ? (i % 4 === 0 ? ["B", "C1"] : ["B"]) : [],
      licence_country: LICENCE[i] ?? "DE",
      vacation_days_per_year: 28,
      vacation_prorated: true,
      // Явно от `now`, а не умолчанием базы: засев «на другую дату» (qa:demo,
      // тест декабря) должен видеть тот же год заведения, что и витрина.
      created_at: nowIso,
      onboarding: {} as Row,
      ...over,
    };
  };

  driverNames.forEach((name, i) =>
    people.push({
      id: randomUUID(),
      org: companyId,
      code: `F-${String(i + 1).padStart(2, "0")}`,
      name,
      role: "driver",
      since: D(-safeBack(1000 - i * 60)),
      flex: i >= STAMM_COUNT,
    }),
  );
  const intern: Person = {
    id: randomUUID(),
    org: companyId,
    code: `F-${String(driverNames.length + 1).padStart(2, "0")}`,
    name: internName,
    role: "driver",
    since: null,
    flex: false,
  };
  people.push(intern);
  office.forEach((o, i) =>
    people.push({
      id: randomUUID(),
      org: companyId,
      code: `B-${String(i + 1).padStart(2, "0")}`,
      name: o.name,
      role: o.role,
      since: D(-safeBack(1400 - i * 200)),
      flex: false,
    }),
  );
  DEPOT_DRIVERS.forEach((name, i) =>
    people.push({
      id: randomUUID(),
      org: depotId,
      code: `P-${String(i + 1).padStart(2, "0")}`,
      name,
      role: "driver",
      since: D(-safeBack(600 - i * 90)),
      flex: i === 3,
    }),
  );
  // Владелец-сотрудник — в конце списка: индексы остальных (права, кассы, даты) не сдвигаются.
  people.push({ id: randomUUID(), org: companyId, code: ownerCode, name: ownerName, role: "management", since: D(-safeBack(3400)), flex: false });
  const INTERN_DAYS = 12;
  await insert(
    admin,
    "employees",
    people.map((p, i) =>
      employeeRow(p, i, {
        // Стажёр в процессе приёма: практика идёт, договора нет, чек-лист закрыт наполовину —
        // это и есть второе жёлтое «скоро» ленты.
        internship_started_on: p === intern ? D(-INTERN_DAYS) : null,
        onboarding:
          p === intern
            ? marks(companyKeys.slice(0, 5), INTERN_DAYS)
            : marks(p.org === companyId ? companyKeys : depotKeys, 20),
      }),
    ),
    "employees",
  );
  if (companyKeys.length > 5) yellowPlanned.push(`onboarding: ${internName}`);
  const byCode = new Map(people.map((p) => [p.code, p]));
  const emp = (code: string) => byCode.get(code) as Person;
  const companyDrivers = people.filter((p) => p.org === companyId && p.role === "driver" && p !== intern);
  const companyStaff = people.filter((p) => p.org === companyId);
  const depotStaff = people.filter((p) => p.org === depotId);

  // ── Personalfragebogen и перенос отпуска (214/215) ──
  // Три человека с полной анкетой — блок карточки «alles vorhanden ✓», PDF без «—»;
  // у остальных пробелы (Wochenarbeitszeit, Staatsangehörigkeit…), «N fehlen» тоже
  // видно. Три состояния отпуска, и ни одно не жёлтое (демо без тревог):
  //   * Katharina Beck — перенос ПОСЧИТАН: заведена в прошлом году, остаток вписан
  //     2 января прошлого года, отпуска прошлого года вычитаются из него;
  //   * Olena Kravets — перенос вписан руками (иначе «unbekannt»: договор давний);
  //   * Mihai Ionescu — «Urlaub übrig heute» вписан сегодня.
  // Строки год/здоровье — в организации сотрудника (same-org-триггеры 214/215).
  {
    const katharina = emp("B-01");
    const olena = emp("B-03");
    const mihai = emp("F-01");
    const sheet: Array<[Person, Row]> = [
      [katharina, { birth_name: "Schulz", birth_place: "Berlin", gender: "w", nationality: "DE", probation: false, probation_months: null, other_employment: false, other_employment_marginal: null }],
      [olena, { birth_name: "Melnyk", birth_place: "Lwiw, Ukraine", gender: "w", nationality: "UA", probation: true, probation_months: 6, other_employment: true, other_employment_marginal: true }],
      [mihai, { birth_name: "", birth_place: "Iași, Rumänien", gender: "m", nationality: "RO", probation: true, probation_months: 3, other_employment: false, other_employment_marginal: null }],
    ];
    await pool(sheet, 3, async ([p, patch]) => {
      await must(
        admin
          .from("employees")
          .update({
            ...patch,
            weekly_hours: 40,
            personengruppe: "101",
            // Гроссбух начинается с года заведения: перенос виден только у тех, кто заведён раньше.
            ...(p === mihai ? {} : { created_at: `${year - 1}-01-10T09:00:00Z` }),
          })
          .eq("id", p.id),
        "personalfragebogen fields",
      );
    });
    await insert(
      admin,
      "employee_hr_health",
      sheet.map(([p]) => ({ organization_id: p.org, employee_id: p.id, severe_disability: false })),
      "hr health",
    );
    await insert(
      admin,
      "employee_vacation_years",
      [
        { organization_id: katharina.org, employee_id: katharina.id, year: year - 1, balance_days: 28, balance_as_of: `${year - 1}-01-02`, carryover_override: null },
        { organization_id: olena.org, employee_id: olena.id, year, balance_days: null, balance_as_of: null, carryover_override: 4 },
        // Остаток ДО будущих отпусков этого года (как пишет anchorForShown): их не больше
        // 12 будних дней, в карточке останется не меньше 12 — без минуса.
        { organization_id: mihai.org, employee_id: mihai.id, year, balance_days: 24, balance_as_of: today, carryover_override: null },
      ],
      "vacation years",
    );
  }

  // Кадровая папка: договор и Führerschein со сроками далеко впереди.
  await insert(
    admin,
    "employee_documents",
    people.flatMap((p, i) => {
      const doc = (over: Row) => ({
        organization_id: p.org,
        employee_id: p.id,
        doc_type: "contract",
        provider: "",
        number: "",
        issued_on: null as string | null,
        expires_on: null as string | null,
        ...over,
      });
      const out: Row[] = [];
      if (p !== intern) out.push(doc({ number: `AV-${2400 + i}`, issued_on: p.since }));
      if (p.role === "driver") {
        out.push(
          doc({
            doc_type: "drivers_license",
            provider: "Fahrerlaubnisbehörde Berlin",
            number: `B${String(940_112 + i * 37)}`,
            issued_on: D(-(1500 - i * 40)),
            expires_on: D(400 + i * 90),
          }),
        );
      }
      return out;
    }),
    "employee documents",
  );

  // ── Туры ──
  type Tour = { id: string; org: string; number: string; driver: Person | null };
  const tours: Tour[] = [
    ...Array.from({ length: 12 }, (_, i) => ({
      id: randomUUID(),
      org: companyId,
      number: `T${i + 1}`,
      driver: emp(`F-${String(i + 1).padStart(2, "0")}`),
    })),
    ...DEPOT_VANS.map((_, i) => ({ id: randomUUID(), org: depotId, number: `P${i + 1}`, driver: emp(`P-0${i + 1}`) })),
  ];
  const ZONES = ["Berlin Mitte", "Brandenburg Süd", "Berlin Spandau", "Potsdam Nord"];
  await insert(
    admin,
    "tours",
    tours.map((t, i) => ({
      id: t.id,
      organization_id: t.org,
      tour_number: t.number,
      zone: t.org === depotId ? "Potsdam" : ZONES[i % 4],
      assigned_employee_id: t.driver?.id ?? null,
    })),
  );
  const tourOf = new Map(tours.map((t) => [t.number, t]));

  // ── Машины ──
  type Van = {
    id: string;
    org: string;
    plate: string;
    make: string;
    model: string;
    fuel: "diesel" | "electric";
    odometer: number;
    monthlyKm: number;
    norm: number;
    driver: Person | null;
    tour: Tour | null;
    tuvInDays: number;
    sinceBack: number;
  };
  const vans: Van[] = [];
  VANS.forEach((v, i) => {
    const tour = i < VANS.length - 1 ? (tourOf.get(`T${i + 1}`) ?? null) : null;
    vans.push({
      id: randomUUID(),
      org: companyId,
      plate: `B-DT ${2001 + i}`,
      make: v.make,
      model: v.model,
      fuel: v.fuel,
      // «+ 186»: без сдвига первая машина показывала ровно «40.000 km» — на первом же экране
      // это читается как выдуманное число (так кадр ушёл в стор 10.11).
      odometer: 40_000 + i * 8_500 + ((i * 377 + 186) % 900),
      monthlyKm: 2_200 + ((i * 137) % 700),
      norm: v.fuel === "electric" ? 28 + (i % 3) : 9.3 + (i % 4) * 0.5,
      // Последняя машина — подменная: без водителя и тура, поэтому «свободна» на дашборде.
      driver: tour?.driver ?? null,
      tour,
      tuvInDays: v.tuvInDays,
      sinceBack: 420 + i * 45,
    });
  });
  DEPOT_VANS.forEach((v, i) => {
    const tour = tourOf.get(`P${i + 1}`) ?? null;
    vans.push({
      id: randomUUID(),
      org: depotId,
      plate: `P-DT ${3001 + i}`,
      make: v.make,
      model: v.model,
      fuel: "diesel",
      odometer: 61_000 + i * 7_400 + ((i * 211 + 417) % 800),
      monthlyKm: 2_000 + i * 180,
      norm: 9.6 + i * 0.3,
      driver: tour?.driver ?? null,
      tour,
      tuvInDays: v.tuvInDays,
      sinceBack: 500 + i * 60,
    });
  });
  const kmLeftOf = (van: Van) => {
    const i = vans.indexOf(van);
    // Хвост 14…103 км — по той же причине, что у пробега: «bis zur Wartung 9.800 km» ровно
    // до сотни бывает раз в жизни машины. Порог «скоро» (≤ 2000 км) хвост не пересекает.
    return (van.org === companyId ? VANS[i].kmLeft : DEPOT_VANS[i - VANS.length].kmLeft) + 14 + ((i * 53) % 90);
  };
  /** Пробег машины на день `n` (отрицательный — прошлое): равномерно ~monthlyKm в месяц. */
  const odoAt = (van: Van, dayIso: string) =>
    Math.max(1_000, van.odometer - Math.round((van.monthlyKm / 30) * daysBetween(dayIso, today)));
  await insert(
    admin,
    "vehicles",
    vans.map((v) => {
      const i = vans.indexOf(v);
      const spec = v.org === companyId ? VANS[i] : { ...DEPOT_VANS[i - VANS.length], fuel: "diesel", status: "active", ownership: "own" };
      return {
        id: v.id,
        organization_id: v.org,
        plate_number: v.plate,
        vehicle_type: "van",
        make: v.make,
        model: v.model,
        year: spec.year,
        fuel_type: v.fuel,
        current_odometer: v.odometer,
        last_service_odometer: v.odometer - (15_000 - kmLeftOf(v)),
        service_interval_km: 15_000,
        status: spec.status,
        avg_fuel_consumption: v.fuel === "electric" ? null : v.norm,
        avg_kwh_consumption: v.fuel === "electric" ? v.norm : null,
        battery_kwh: v.fuel === "electric" ? 113 : null,
        tank_liters: v.fuel === "electric" ? null : 75,
        assigned_employee_id: v.driver?.id ?? null,
        tour_id: v.tour?.id ?? null,
        client_tour_number: v.tour?.number ?? null,
        postal_code: v.org === depotId ? "14469" : `${10115 + i * 111}`,
        geo_zone: v.org === depotId ? "Potsdam" : i % 2 === 0 ? "Berlin" : "Brandenburg",
        has_scanner: true,
        has_fire_extinguisher: true,
        has_cargo_net: true,
        has_blaue_mappe: true,
        has_warning_triangle: true,
        has_first_aid_kit: true,
        has_hand_truck: true,
        has_safety_shoes: true,
        has_safety_vest: true,
        gross_weight_kg: 3500,
        ownership: spec.ownership,
        in_fleet_since: D(-v.sinceBack),
      };
    }),
  );
  const van = (plate: string) => vans.find((v) => v.plate === plate) as Van;

  // История закреплений (150): у первой машины — смена водителя. Глубина — 13 месяцев
  // (HISTORY_BACK): заправки года по выписке Hoyer (seed-fuel.ts) привязываются к машине
  // через закрепление на момент, и без него старые заправки остались бы «без машины».
  // Первая машина: Mihai (F-01) → FLEX Kamil (F-13) с его первого рабочего дня → снова Mihai;
  // карта машины ходит вместе с ней (журнал передач карт ниже).
  const HISTORY_BACK = 398;
  const flexBack = daysBetween(emp("F-13").since as string, today) - 1;
  const withDriver = vans.filter((v) => v.driver);
  const assignRows: Row[] = withDriver.map((v) => ({
    organization_id: v.org,
    vehicle_id: v.id,
    employee_id: (v.driver as Person).id,
    assigned_at: T(v === withDriver[0] ? -91 : -Math.min(v.sinceBack - 5, HISTORY_BACK)),
    released_at: null as string | null,
    assigned_by: ownerUserId,
    comment: "",
    start_known: true,
  }));
  assignRows.push(
    {
      organization_id: companyId,
      vehicle_id: withDriver[0].id,
      employee_id: (withDriver[0].driver as Person).id,
      assigned_at: T(-HISTORY_BACK),
      released_at: T(-(flexBack + 1), 15),
      assigned_by: ownerUserId,
      comment: "",
      start_known: true,
    },
    {
      organization_id: companyId,
      vehicle_id: withDriver[0].id,
      employee_id: emp("F-13").id,
      assigned_at: T(-flexBack),
      released_at: T(-92, 15),
      assigned_by: ownerUserId,
      comment: "",
      start_known: true,
    },
  );
  await insert(admin, "vehicle_assignments", assignRows, "assignments");

  // Документы машин: TÜV и Zulassung всем (без Zulassung лента краснеет «отсутствует»).
  await insert(
    admin,
    "vehicle_documents",
    vans.flatMap((v) => [
      { organization_id: v.org, vehicle_id: v.id, doc_type: "tuv_hu", provider: "TÜV Rheinland", expires_on: D(v.tuvInDays) },
      { organization_id: v.org, vehicle_id: v.id, doc_type: "registration", provider: "Kfz-Zulassungsstelle", expires_on: null },
    ]),
    "vehicle documents",
  );

  // ── Журнал пробега: точка на конец каждого месяца за 13 месяцев + сегодняшняя ──
  const monthEnd = (offset: number) => {
    const first = addMonthsClamped(`${today.slice(0, 7)}-01`, offset + 1);
    return addDaysIso(first, -1);
  };
  const odoRows: Row[] = [];
  for (const v of vans) {
    for (let m = -13; m <= -1; m++) {
      const day = monthEnd(m);
      if (daysBetween(day, today) > v.sinceBack) continue;
      odoRows.push({
        organization_id: v.org,
        vehicle_id: v.id,
        odometer: odoAt(v, day),
        recorded_at: `${day}T15:00:00Z`,
        recorded_by: ownerUserId,
        comment: "",
        source: "monthly_round",
      });
    }
    odoRows.push({
      organization_id: v.org,
      vehicle_id: v.id,
      odometer: v.odometer,
      recorded_at: ago(3),
      recorded_by: ownerUserId,
      comment: "",
      source: "manual",
    });
  }
  await insert(admin, "vehicle_odometer_entries", odoRows, "odometer");

  // ── Топливо: ручных месячных строк (`fuel_entries`) больше нет — аудит ведётся по месяцам
  // выписки Hoyer (спек аудита по месяцам, § 6 «Демо»). Литры месяца seed-fuel.ts берёт из
  // пробега между месячными точками журнала одометра выше и нормы машины.

  // ── Обходы: раз в два месяца год назад; огнетушитель с наклейки ──
  const lastDayOfMonth = (iso: string) => addDaysIso(addMonthsClamped(`${iso.slice(0, 7)}-01`, 1), -1);
  // Один огнетушитель — жёлтый (срок через ~20 дней, окно 8–30 дней), остальные — через 6–18 мес.
  const yellowFx = (() => {
    const candidates = [lastDayOfMonth(today), lastDayOfMonth(D(31))].map((d) => ({ d, left: daysBetween(today, d) }));
    const fit = candidates.filter((c) => c.left >= 8 && c.left <= 30).sort((a, b) => Math.abs(a.left - 20) - Math.abs(b.left - 20));
    return fit[0]?.d ?? null;
  })();
  const FX_VAN = "B-DT 2007";
  if (yellowFx) yellowPlanned.push(`fire extinguisher ${FX_VAN} due ${yellowFx}`);
  const fullEquipment = {
    driver_folder: true,
    cargo_net: true,
    warning_triangle: true,
    first_aid_kit: true,
    hand_truck: true,
    fire_extinguisher: true,
    safety_shoes: true,
    safety_vest: true,
  };
  const inspRows: Row[] = [];
  vans.forEach((v, i) => {
    const fxDue = v.plate === FX_VAN && yellowFx ? yellowFx : lastDayOfMonth(D(180 + ((i * 37) % 360)));
    const last = 8 + ((i * 5) % 25); // последний обход 8–32 дня назад: до следующего > 10 дней
    for (let k = 5; k >= 0; k--) {
      const back = last + k * 61;
      if (back > v.sinceBack) continue;
      inspRows.push({
        organization_id: v.org,
        vehicle_id: v.id,
        inspected_on: D(-back),
        odometer: odoAt(v, D(-back)),
        condition: 8 + ((i + k) % 3),
        equipment: fullEquipment,
        notes: k === 2 && i % 4 === 1 ? "Warnweste ersetzt" : "",
        inspected_by: ownerUserId,
        fire_extinguisher_due: fxDue,
      });
    }
  });
  await insert(admin, "vehicle_inspections", inspRows, "inspections");

  // ── Ремонты: засеваются ниже, в блоке «Мастерская» (им нужны позиции склада) ──

  // ── Задачи по машинам: одна открытая (третье жёлтое), остальные сделаны ──
  const TASKS: Array<{ plate: string; title: string; type: string; due: number; open?: boolean }> = [
    { plate: "B-DT 2005", title: "TÜV-Termin vereinbaren", type: "inspection_prep", due: 12, open: true },
    { plate: "B-DT 2002", title: "Scheibenwischer erneuern", type: "other", due: -6 },
    { plate: "B-DT 2007", title: "Dachträger demontieren", type: "other", due: -14 },
    { plate: "B-DT 2001", title: "Innenreinigung nach Fahrerwechsel", type: "cleaning", due: -88 },
    { plate: "B-DT 2003", title: "Kopie Zulassung ins Fahrzeug legen", type: "document", due: -40 },
    { plate: "B-DT 2009", title: "Reifenwechsel Sommer → Winter", type: "tires", due: -170 },
    { plate: "B-DT 2010", title: "Reifenwechsel Winter → Sommer", type: "tires", due: -330 },
  ];
  await insert(
    admin,
    "vehicle_tasks",
    TASKS.map((t) => ({
      organization_id: companyId,
      vehicle_id: van(t.plate).id,
      title: t.title,
      description: "",
      task_type: t.type,
      status: t.open ? "open" : "done",
      due_date: D(t.due),
      created_by: ownerUserId,
      done_at: t.open ? null : T(t.due - 1, 14),
      done_by: t.open ? null : ownerUserId,
    })),
    "tasks",
  );
  yellowPlanned.push("task: TÜV-Termin vereinbaren (B-DT 2005)");

  // ── Рекламации: год работы, почти всё решено ──
  const COMPLAINTS = [
    { code: "F-02", tour: "T2", back: 14, type: "damage", client: "accepted", internal: "resolved", value: 25, text: "Paket beschädigt angekommen — Karton eingedrückt" },
    { code: "F-01", tour: "T1", back: 20, type: "damage", client: "accepted", internal: "resolved", value: 45, text: "Verpackung aufgerissen, Inhalt unbeschädigt" },
    { code: "F-05", tour: "T5", back: 6, type: "loss", client: "submitted", internal: "in_progress", value: 89, text: "Paket nicht auffindbar — letzter Scan im Depot" },
    { code: "F-07", tour: "T7", back: 2, type: "delay", client: "open", internal: "open", value: 0, text: "Zustellung einen Tag verspätet — Kunde reklamiert" },
    { code: "F-03", tour: "T3", back: 9, type: "other", client: "submitted", internal: "resolved", value: 0, text: "Falsche Zustelladresse im Auftrag — geklärt" },
    { code: "F-09", tour: "T9", back: 47, type: "damage", client: "rejected", internal: "resolved", value: 60, text: "Glasware zerbrochen — unzureichend verpackt" },
    { code: "F-11", tour: "T11", back: 73, type: "loss", client: "accepted", internal: "resolved", value: 120, text: "Paket als zugestellt gescannt, Kunde bestreitet" },
    { code: "F-04", tour: "T4", back: 102, type: "delay", client: "accepted", internal: "resolved", value: 0, text: "Abholung verpasst, am Folgetag nachgeholt" },
    { code: "F-08", tour: "T8", back: 141, type: "damage", client: "accepted", internal: "resolved", value: 35, text: "Nasser Karton nach Regen" },
    { code: "F-12", tour: "T12", back: 188, type: "other", client: "submitted", internal: "resolved", value: 0, text: "Beschwerde über Parken in der Einfahrt" },
    { code: "F-06", tour: "T6", back: 236, type: "loss", client: "accepted", internal: "resolved", value: 75, text: "Paket im Paketshop nicht auffindbar" },
    { code: "F-10", tour: "T10", back: 301, type: "damage", client: "accepted", internal: "resolved", value: 50, text: "Ecke eingedrückt, Kunde hat Foto geschickt" },
  ];
  await insert(
    admin,
    "complaints",
    COMPLAINTS.map((c, i) => ({
      organization_id: companyId,
      parcel_number: `KEP-${83_900_000 + i * 104_729}`,
      driver_id: emp(c.code).id,
      occurred_on: D(-c.back),
      // 257: новые поля пишем явно — триггер синхронизации выводит старые из них.
      kind: c.type === "loss" ? "not_received" : c.type === "delay" ? "not_delivered" : c.type,
      status: c.internal === "resolved" ? "resolved" : c.client === "open" ? "open" : "waiting_client",
      due_at:
        c.internal !== "resolved" && c.client === "open"
          ? endOfDayIn(addWorkingDays(D(-c.back), COMPLAINT_WORKING_DAYS, new Map()), DEMO_TIMEZONE).toISOString()
          : null,
      type: c.type,
      description: c.text,
      client_status: c.client,
      internal_status: c.internal,
      tour_id: tourOf.get(c.tour)?.id ?? null,
      value: c.value,
      comment: "",
      recorded_by: ownerUserId,
    })),
    "complaints",
  );

  // ── Warenschaden (267): одна «ожидается» (из жалобы «потеряна») и одна «в поиске» ──
  // `created_at` — сегодня (п. 11 спека): ночной крон «ohne Folgen» закрывает ожидаемые
  // старше срока фирмы (60 дней), и сцена «ожидается» не должна исчезнуть в первую ночь.
  {
    const lostComplaintId = randomUUID();
    const lostDriver = emp("F-06");
    await must(
      admin.from("complaints").insert({
        id: lostComplaintId,
        organization_id: companyId,
        parcel_number: "KEP-84877201",
        driver_id: lostDriver.id,
        occurred_on: D(-6),
        kind: "not_received",
        status: "lost",
        resolution: "lost",
        closed_at: nowIso,
        due_at: null,
        type: "loss",
        description: "Paket laut Kunde nicht angekommen, Ablageort unklar",
        client_status: "open",
        internal_status: "resolved",
        tour_id: tourOf.get("T6")?.id ?? null,
        value: 0,
        comment: "",
        recorded_by: ownerUserId,
      }),
      "complaints (lost) insert",
    );
    // Бумага пришла так, что до конца поиска два рабочих дня: received_on + 3 р.д. = сегодня + 2 р.д.
    const dueDay = addWorkingDays(today, 2, new Map());
    let receivedOn = today;
    for (let k = 1; k <= 7; k++) {
      if (addWorkingDays(D(-k), 3, new Map()) === dueDay) {
        receivedOn = D(-k);
        break;
      }
    }
    const openDriver = emp("F-09");
    // Строки разной формы — раздельно: пакетная вставка подставила бы NULL в
    // `no_prior_complaint` (not null) первой строки.
    const wsRows = [
      {
        organization_id: companyId,
        complaint_id: lostComplaintId,
        parcel_number: "KEP-84877201",
        status: "expected",
        kind: "lost",
        driver_id: lostDriver.id,
        driver_source: "complaint",
        client_tour_no: "T6",
        created_at: nowIso,
        status_changed_at: nowIso,
        created_by: ownerUserId,
      },
      {
        organization_id: companyId,
        complaint_id: null,
        parcel_number: "608412345678",
        status: "open",
        kind: "damaged",
        received_on: receivedOn,
        search_due_at: endOfDayIn(dueDay, DEMO_TIMEZONE).toISOString(),
        amount_eur: 89.9,
        client_claim_no: "UHB-DEMO-0001",
        driver_id: openDriver.id,
        driver_source: "plan",
        client_tour_no: "T9",
        no_prior_complaint: true,
        created_at: nowIso,
        status_changed_at: nowIso,
        created_by: ownerUserId,
      },
    ];
    for (const row of wsRows) await insert(admin, "warenschaden_claims", [row], "warenschaden_claims");
  }

  // ── Осмотр повреждений с тремя подписями и метками ──
  const signatureFiles: Array<{ path: string; wave: number }> = [];
  {
    const dmgVan = van("B-DT 2003");
    const culprit = emp("F-03");
    const inspectionId = randomUUID();
    await must(
      admin.from("vehicle_damage_inspections").insert({
        id: inspectionId,
        organization_id: companyId,
        vehicle_id: dmgVan.id,
        created_by: ownerUserId,
        status: "submitted",
        submitted_at: T(-5, 12),
        culprit_employee_id: culprit.id,
        culprit_note: "Kratzer beim Rangieren an der Laderampe — Fahrer hat den Schaden selbst gemeldet.",
        repair_cost_estimate: 180,
        estimate_note: "Kostenvoranschlag Werkstatt Berlin-Nord: polieren und ausbeulen.",
      }),
      "damage inspection",
    );
    const sigs = [
      { role: "driver", name: culprit.name, employee: culprit.id, user: null },
      { role: "inspector", name: ownerName, employee: null, user: ownerUserId },
      { role: "witness", name: emp("F-01").name, employee: null, user: null },
    ];
    const sigRows = sigs.map((s, k) => {
      const path = `${companyId}/${inspectionId}/${s.role}.png`;
      signatureFiles.push({ path, wave: k });
      return {
        organization_id: companyId,
        inspection_id: inspectionId,
        role: s.role,
        signer_employee_id: s.employee,
        signer_user_id: s.user,
        signer_name: s.name,
        signature_path: path,
        signed_at: T(-5, 12),
      };
    });
    await insert(admin, "vehicle_damage_signatures", sigRows, "damage signatures");
    const MARKS = [
      { view: "right", zone_id: "door-sliding", label: "Schiebetür", damage_type: "scratch", severity: "light", comment: "Kratzer beim Beladen", points: [{ x: 311, y: 157 }] },
      { view: "front", zone_id: "bumper-front", label: "Stoßfänger vorne", damage_type: "dent", severity: "medium", comment: "Delle — Parkrempler", points: [{ x: 320, y: 261 }] },
      { view: "front", zone_id: "windshield", label: "Windschutzscheibe", damage_type: "chip", severity: "light", comment: "Steinschlag, klein", points: [{ x: 320, y: 134 }] },
      { view: "left", zone_id: "door-front", label: "Fahrertür", damage_type: "scratch", severity: "light", comment: "", points: [{ x: 220, y: 170 }] },
    ];
    await insert(
      admin,
      "vehicle_damage_marks",
      MARKS.map((m) => ({ organization_id: companyId, inspection_id: inspectionId, ...m, mark_kind: "point", source: "manual" })),
      "damage marks",
    );
  }

  // ── Передачи машин под подпись ──
  {
    const acts = [
      { plate: "B-DT 2001", back: 91, reason: "reassignment", fuel: 82 },
      { plate: "B-DT 2002", back: 21, reason: "scheduled", fuel: 64 },
      { plate: "P-DT 3002", back: 58, reason: "reassignment", fuel: 71 },
    ].map((a) => {
      const v = van(a.plate);
      return { ...a, v, id: randomUUID() };
    });
    await insert(
      admin,
      "vehicle_handovers",
      acts.map((a) => ({
        id: a.id,
        organization_id: a.v.org,
        vehicle_id: a.v.id,
        from_employee_id: null as string | null,
        to_employee_id: (a.v.driver as Person).id,
        odometer_km: odoAt(a.v, D(-a.back)),
        reason: a.reason,
        reason_note: null as string | null,
        note: "",
        status: "submitted",
        created_by: ownerUserId,
        submitted_at: T(-a.back, 7),
        fuel_percent: a.fuel,
        fuel_liters: null as number | null,
        reading_source: "manual",
      })),
      "handovers",
    );
    const hsRows: Row[] = [];
    acts.forEach((a, k) => {
      for (const role of ["driver_to", "company"] as const) {
        const path = `${a.v.org}/${a.id}/${role}.png`;
        signatureFiles.push({ path, wave: k + (role === "company" ? 1 : 3) });
        hsRows.push({
          organization_id: a.v.org,
          handover_id: a.id,
          role,
          signer_employee_id: role === "driver_to" ? (a.v.driver as Person).id : null,
          signer_name: role === "driver_to" ? (a.v.driver as Person).name : ownerName,
          signature_path: path,
          signed_at: T(-a.back, 7),
        });
      }
    });
    await insert(admin, "vehicle_handover_signatures", hsRows, "handover signatures");
  }

  // ── Мастерская: склад выше минимума, оборудование с UVV в порядке ──
  let repairsSeeded = false;
  {
    const CATALOG = DEMO_WORKSHOP_CATALOG.map((c) => ({ ...c, id: randomUUID() }));
    await insert(
      admin,
      "workshop_items",
      CATALOG.map((c) => ({
        id: c.id,
        company_id: companyId, // 246: склад лежит на фирме (головная организация)
        name: c.name,
        category: c.category,
        unit: c.unit,
        min_quantity: c.min,
        compatible_models: c.models,
        part_number: c.part,
      })),
      "workshop items",
    );
    // Закупка раз в квартал, расход по месяцу — остаток в конце ровно `stock`.
    // Расход без записи о работе обязан назвать причину (246, reason): этот расход — свободный,
    // «ежемесячное потребление мастерской». Расход В ремонт пишут сами демо-ремонты
    // (buildDemoRepairRows: движение со ссылкой repair_part_id, причина ему не нужна).
    const moves: Row[] = [];
    CATALOG.forEach((c, i) => {
      const perMonth = Math.max(1, Math.round(c.min / 3));
      let balance = 0;
      const outs: Array<{ back: number; qty: number }> = [];
      for (let m = 11; m >= 0; m--) outs.push({ back: m * 30 + 3 + (i % 9), qty: perMonth });
      const totalOut = outs.reduce((s, o) => s + o.qty, 0);
      const totalIn = totalOut + c.stock;
      const ins = [0, 1, 2, 3].map((q) => ({ back: 360 - q * 90 + (i % 5), qty: Math.round(totalIn / 4) }));
      ins[3].qty = totalIn - ins[0].qty - ins[1].qty - ins[2].qty;
      const events = [
        ...ins.map((x) => ({ ...x, kind: "in" as const })),
        ...outs.map((x) => ({ ...x, kind: "out" as const })),
      ].sort((a, b) => b.back - a.back || (a.kind === "in" ? -1 : 1));
      events.forEach((e) => {
        balance += e.kind === "in" ? e.qty : -e.qty;
        if (balance < 0) throw new SeedError(`workshop balance < 0 for ${c.name}`);
        moves.push({
          company_id: companyId,
          item_id: c.id,
          kind: e.kind,
          quantity: e.qty,
          unit_price: e.kind === "in" ? c.price : null,
          occurred_on: D(-e.back),
          note: "",
          reason: e.kind === "out" ? "Monatlicher Werkstattverbrauch" : "",
          recorded_by: ownerUserId,
          // 252: поставщик только у прихода; первый приход позиции — начальный остаток.
          supplier: e.kind === "in" && e.back < 300 ? ["Würth", "ATU", "Stahlgruber"][(i + e.back) % 3] : "",
          is_adjustment: e.kind === "in" && e.back >= 300,
        });
      });
    });
    await insert(admin, "workshop_movements", moves, "workshop movements");

    const EQUIPMENT = [
      { name: "Hebebühne Consul H300", description: "2-Säulen-Hebebühne, 3 t", back: 700, cost: 6400, supplier: "Consul", serial: "CH300-4471", uvv: 12, warranty: null as string | null, checks: [460, 95] },
      { name: "Kompressor Atlas 90 L", description: "Druckluft für Werkstatt und Reifen", back: 1100, cost: 890, supplier: "Atlas", serial: "AT90-0192", uvv: 24, warranty: null, checks: [790, 60] },
      { name: "Reifenmontiermaschine RM-500", description: "Montage/Demontage bis 24 Zoll", back: 430, cost: 3250, supplier: "ATH-Heinl", serial: "RM500-2210", uvv: 12, warranty: null, checks: [400, 120] },
      { name: "Diagnosegerät OBD Pro", description: "Fehlerspeicher, Serviceintervall zurücksetzen", back: 150, cost: 890, supplier: "Autel", serial: "AUT-OBD-4417", uvv: null, warranty: D(210), checks: [] },
      { name: "Werkstattwagen mit Werkzeug", description: "7 Schubladen, Grundausstattung", back: 260, cost: 1180, supplier: "Hazet", serial: "HZ-7SD-118", uvv: null, warranty: null, checks: [] },
    ].map((e) => ({ ...e, id: randomUUID() }));
    await insert(
      admin,
      "workshop_equipment",
      EQUIPMENT.map((e) => ({
        id: e.id,
        company_id: companyId,
        name: e.name,
        description: e.description,
        purchased_on: D(-e.back),
        purchase_cost: e.cost,
        supplier: e.supplier,
        serial_number: e.serial,
        uvv_interval_months: e.uvv,
        warranty_until: e.warranty,
      })),
      "workshop equipment",
    );
    await insert(
      admin,
      "workshop_equipment_checks",
      EQUIPMENT.flatMap((e) =>
        e.checks.map((back) => ({
          company_id: companyId,
          equipment_id: e.id,
          checked_on: D(-back),
          result: "passed",
          note: "",
          recorded_by: ownerUserId,
        })),
      ),
      "uvv checks",
    );

    // ── Ремонты (248): прямыми вставками служебного ключа ──
    // Функции repair_* ночному сбросу недоступны (нужен пользователь), а запись в таблицы
    // служебному ключу открыта. Набор небольшой и согласованный; строки собирает чистая
    // buildDemoRepairRows (проверена против миграций). Известное упрощение — в её шапке:
    // без точек журнала пробега, сбросов регламента и событий статуса. Любой сбой здесь
    // логируется и не ломает ночной сброс: демо без ремонтов лучше, чем без демо.
    try {
      const stockOf = (part: string) => {
        const c = CATALOG.find((x) => x.part === part);
        if (!c) throw new SeedError(`demo repairs: stock item ${part} missing`);
        return { id: c.id, name: c.name, part_number: c.part, unit: c.unit, price: c.price, compatible_models: c.models };
      };
      const asVan = (plate: string) => {
        const v = van(plate);
        return { id: v.id, orgId: v.org, odometer: v.odometer };
      };
      const rows = buildDemoRepairRows({
        companyId,
        userId: ownerUserId,
        today,
        newId: randomUUID,
        open: asVan(DEMO_REPAIR_PLAN.open.plate), // Ducato: засев уже держит его в in_maintenance
        done: asVan(DEMO_REPAIR_PLAN.done.plate),
        recorded: asVan(DEMO_REPAIR_PLAN.recorded.plate),
        cancelled: asVan(DEMO_REPAIR_PLAN.cancelled.plate),
        stockOpen: stockOf(DEMO_REPAIR_PLAN.open.part),
        stockDone: stockOf(DEMO_REPAIR_PLAN.done.part),
      });
      // Порядок важен: движение ссылается на запчасть, запчасть и событие — на ремонт.
      await must(admin.from("repairs").insert(rows.repairs), "demo repairs insert");
      await must(admin.from("repair_parts").insert(rows.repair_parts), "demo repair parts insert");
      await must(admin.from("workshop_movements").insert(rows.workshop_movements), "demo repair movements insert");
      await must(admin.from("repair_stage_events").insert(rows.repair_stage_events), "demo repair stage events insert");
      repairsSeeded = true;
    } catch (e) {
      console.error("demo seed: repairs skipped —", e instanceof Error ? e.message : e);
      // Недописанный набор хуже пустого: убираем всё, что успело лечь (ремонты этой фирмы
      // в демо только наши). Порядок обратный вставке; сбой очистки не должен вылететь наружу.
      try {
        await admin.from("repair_stage_events").delete().eq("company_id", companyId).select("id");
        await admin.from("workshop_movements").delete().eq("company_id", companyId).not("repair_part_id", "is", null).select("id");
        await admin.from("repair_parts").delete().eq("company_id", companyId).select("id");
        await admin.from("repairs").delete().eq("company_id", companyId).select("id");
      } catch (cleanupError) {
        console.error("demo seed: repairs cleanup failed —", cleanupError instanceof Error ? cleanupError.message : cleanupError);
      }
    }
  }

  // ── Инвентарь (223, 240): один реестр фирмы, всё на месте и выше минимума ──
  // Без пересчётов: состояние вещи и пересчёт пишут только функции 224 под живым
  // пользователем, а ночной сброс ходит служебным ключом. Обычная вставка вещей
  // разрешена (номер INV-… выдаёт триггер, событие «Добавлена» — тоже), поэтому
  // посетитель видит реестр и сам может начать пересчёт фирмы по своим местам,
  // переместить, списать. Ничего красного и жёлтого: остатки выше минимума, пропавших
  // нет. Свой номер с текстом старой наклейки — у кофемашины; остальные выдаёт программа.
  // С 240 инвентарь один на фирму: места и вещи на голове; комнаты лежат в
  // месте-локации своей локации (его заводит триггер на organizations), «Garage» —
  // общее место фирмы. Комната «Lager» в «Cottbus», где посетитель не член, ему не
  // видна — видно, как инвентарь прячет чужую локацию.
  {
    const places = async (location: string, names: string[]) => {
      const parent = await must(
        admin
          .from("inventory_places")
          .select("id")
          .eq("kind", "location")
          .eq("location_org_id", location)
          .single(),
        "inventory location place",
      );
      const rows = await must(
        admin
          .from("inventory_places")
          .insert(
            names.map((name) => ({
              organization_id: companyId,
              kind: "room",
              parent_place_id: parent?.id as string,
              name,
              created_by: ownerUserId,
            })),
          )
          .select("id, name"),
        "inventory places",
      );
      return new Map((rows ?? []).map((r) => [r.name as string, r.id as string]));
    };
    const office = await places(companyId, ["Büro", "Besprechungsraum", "Küche", "Abstellraum"]);
    const depotPlaces = await places(depotId, ["Halle"]);
    const hiddenPlaces = await places(hiddenDepotId, ["Lager"]);
    const shared = await must(
      admin
        .from("inventory_places")
        .insert({ organization_id: companyId, kind: "shared", name: "Garage", created_by: ownerUserId })
        .select("id")
        .single(),
      "inventory shared place",
    );
    const sharedPlaces = new Map([["Garage", (shared as { id: string } | null)?.id as string]]);
    const placesOf = new Map([
      [companyId, office],
      [depotId, depotPlaces],
      [hiddenDepotId, hiddenPlaces],
      ["shared", sharedPlaces],
    ]);
    const ITEMS: Array<{ org: string; place: string; row: Row }> = [
      { org: companyId, place: "Büro", row: { kind: "piece", name: "Laptop Lenovo ThinkPad E14", category: "it", manufacturer: "Lenovo", model: "ThinkPad E14", serial_number: "PF4KX2L9", purchased_on: D(-410), unit_cost_net: 749, supplier: "Cyberport" } },
      { org: companyId, place: "Büro", row: { kind: "piece", name: "Monitor Dell P2422H", category: "it", manufacturer: "Dell", model: "P2422H", purchased_on: D(-520), unit_cost_net: 189, place_detail: "Tisch am Fenster" } },
      { org: companyId, place: "Büro", row: { kind: "piece", name: "Drucker Brother MFC-L2750DW", category: "office", manufacturer: "Brother", model: "MFC-L2750DW", purchased_on: D(-300), unit_cost_net: 279 } },
      { org: companyId, place: "Besprechungsraum", row: { kind: "piece", name: "Beamer Epson EB-W51", category: "it", manufacturer: "Epson", model: "EB-W51", purchased_on: D(-700), unit_cost_net: 519 } },
      { org: companyId, place: "Küche", row: { kind: "piece", name: "Kaffeemaschine Jura E8", category: "kitchen", inventory_number: "K-01", legacy_label: "Küche 1", purchased_on: D(-330), unit_cost_net: 899 } },
      { org: companyId, place: "Küche", row: { kind: "piece", name: "Erste-Hilfe-Koffer DIN 13157", category: "safety", purchased_on: D(-200), unit_cost_net: 39.9 } },
      { org: companyId, place: "Abstellraum", row: { kind: "stock", name: "Kopierpapier A4", category: "consumables", unit: "ream", quantity: 24, min_quantity: 10, unit_cost_net: 4.9 } },
      { org: companyId, place: "Abstellraum", row: { kind: "stock", name: "Warnwesten", category: "safety", unit: "pcs", quantity: 30, min_quantity: 10, unit_cost_net: 2.4 } },
      { org: depotId, place: "Halle", row: { kind: "piece", name: "Hubwagen Jungheinrich AM 22", category: "tools", manufacturer: "Jungheinrich", purchased_on: D(-800), unit_cost_net: 389 } },
      { org: depotId, place: "Halle", row: { kind: "stock", name: "Klebeband braun 50 mm", category: "consumables", unit: "roll", quantity: 40, min_quantity: 12, unit_cost_net: 1.6 } },
      { org: "shared", place: "Garage", row: { kind: "piece", name: "Kompressor Einhell TE-AC 270/50", category: "tools", manufacturer: "Einhell", model: "TE-AC 270/50", purchased_on: D(-540), unit_cost_net: 229 } },
      { org: "shared", place: "Garage", row: { kind: "stock", name: "AdBlue Kanister 10 l", category: "consumables", unit: "pcs", quantity: 8, min_quantity: 4, unit_cost_net: 12.9 } },
      { org: hiddenDepotId, place: "Lager", row: { kind: "piece", name: "Rollcontainer RC 1200", category: "tools", purchased_on: D(-260), unit_cost_net: 145 } },
    ];
    // По одной: номера INV-… идут по порядку строк, а разнородные строки в пакете
    // получили бы NULL вместо умолчаний (AGENTS.md).
    for (const it of ITEMS) {
      const placeId = placesOf.get(it.org)?.get(it.place);
      await must(
        admin
          .from("inventory_items")
          .insert({ inventory_number: "", ...it.row, organization_id: companyId, place_id: placeId, created_by: ownerUserId })
          .select("id")
          .single(),
        `inventory item ${it.row.name}`,
      );
    }
    // Принтер фирмы для наклеек на ленту (235): профиль головной компании, его видит и
    // депо. Посетитель сразу видит превью ленты и печать картинками, а не «добавь принтер».
    await must(
      admin
        .from("inventory_label_profiles")
        .insert({ organization_id: companyId, name: "Büro · PT-P750W", model: "PT-P750W", tape_mm: 24 })
        .select("id")
        .single(),
      "inventory label profile",
    );
  }

  // ── Топливные карты: у каждого водителя со своей машиной ──
  // Раньше все карты были «действует, срок 200+ дней» (правило 29.09 «ничего красного»); с 10.11
  // правило снято — реестр показывает все состояния, какие видит фирма после года работы:
  //   * срок истекает: у B-DT 2007 (11 дней) и P-DT 3002 (24 дня) — окно предупреждения 30 дней;
  //   * заблокирована: карта B-DT 2005 закрыта Hoyer 9 дней назад (PIN), водитель с того дня
  //     ездит с резервной картой — журнал: возврат заблокированной, выдача резервной;
  //   * утеряна: карта B-DT 2010 пропала 38 дней назад, по журналу — возврат и выдача
  //     ЗАМЕННОЙ карты (как `replace_fuel_card`), водитель заправляется дальше по новой.
  // Заправки сида идут через тот же резолвер, что у импорта, и сами ложатся на карту,
  // которая была у водителя на дату. Сторож — qa:demo (карты по статусам, привязка 0 непривязанных).
  {
    const holders = [...companyDrivers.slice(0, 11), ...depotStaff];
    const cards = holders.map((h, i) => ({
      id: randomUUID(),
      org: h.org,
      number: `7008 4412 ${String(i + 1).padStart(4, "0")}`,
      holder: h,
      valid: D(
        { "B-DT 2007": 11, "P-DT 3002": 24 }[vans.find((v) => v.driver === h)?.plate as string] ?? 200 + ((i * 53) % 500),
      ),
      pin: i % 2 === 0 ? String(1000 + ((i * 7919) % 9000)) : null,
      // Выдана 13 месяцев назад (не раньше приёма): год заправок по выписке находит держателя.
      issuedBack: Math.min(HISTORY_BACK, daysBetween(h.since ?? today, today)),
    }));
    const spare = { id: randomUUID(), org: companyId, number: "7008 4412 0099", valid: D(610) };
    // Карты «с историей» (см. комментарий выше): по номеру машины держателя. Нет такой машины
    // (состав парка поменяли) — сценарий просто не включается, остальное работает как раньше.
    const cardOfPlate = (plate: string) => cards.find((c) => vans.find((v) => v.plate === plate)?.driver === c.holder);
    const lostCard = cardOfPlate("B-DT 2010");
    const blockedCard = cardOfPlate("B-DT 2005");
    const replacement = lostCard
      ? { id: randomUUID(), org: lostCard.org, number: "7008 4412 0098", valid: D(730) }
      : null;
    await insert(
      admin,
      "fuel_cards",
      [
        ...cards.map((c) => ({
          id: c.id,
          organization_id: c.org,
          provider: "Hoyer",
          card_number: c.number,
          valid_until: c.valid,
          status: c === lostCard ? "lost" : c === blockedCard ? "blocked" : "active",
          fuel_type: vans.find((v) => v.driver === c.holder)?.fuel === "electric" ? "electric" : "diesel",
          consumption_norm: vans.find((v) => v.driver === c.holder && v.fuel === "diesel")?.norm ?? null,
          // 400 л: месяц самой «прожорливой» машины ~300 л — полоса лимита не желтеет к концу месяца.
          monthly_limit_liters: 400,
          // Утерянная и заблокированная карта у водителя не числится — она сдана в офис.
          current_holder_id: c === lostCard || c === blockedCard ? null : c.holder.id,
          note: c === lostCard ? "Verloren gemeldet, bei Hoyer gesperrt – Ersatzkarte ausgegeben." : c === blockedCard ? "Von Hoyer gesperrt (PIN dreimal falsch) – Reservekarte im Einsatz." : "",
        })),
        {
          id: spare.id,
          organization_id: spare.org,
          provider: "Hoyer",
          card_number: spare.number,
          valid_until: spare.valid,
          status: "active",
          fuel_type: "diesel",
          consumption_norm: null,
          monthly_limit_liters: null,
          // Резервная карта у водителя заблокированной; нет такой — лежит на базе.
          current_holder_id: blockedCard?.org === spare.org ? blockedCard.holder.id : null,
          note: "",
        },
        ...(replacement && lostCard
          ? [{
              id: replacement.id,
              organization_id: replacement.org,
              provider: "Hoyer",
              card_number: replacement.number,
              valid_until: replacement.valid,
              status: "active",
              fuel_type: "diesel",
              consumption_norm: vans.find((v) => v.driver === lostCard.holder && v.fuel === "diesel")?.norm ?? null,
              monthly_limit_liters: 400,
              current_holder_id: lostCard.holder.id,
              note: "Ersatz für die verlorene Karte " + lostCard.number,
            }]
          : []),
      ],
      "fuel cards",
    );
    // Журнал выдач по дате по возрастанию: триггер 195 не принимает выдачу «раньше последней».
    await insert(
      admin,
      "fuel_card_handovers",
      cards.map((c) => ({
        organization_id: c.org,
        card_id: c.id,
        action: "issued",
        employee_id: c.holder.id,
        occurred_on: D(-c.issuedBack),
        note: "",
        recorded_by: ownerUserId,
      })),
      "card handovers",
    );
    // Карта первой машины ходит с машиной: на время FLEX-водителя — у него (закрепления выше).
    const firstCard = cards.find((c) => c.holder === withDriver[0].driver);
    if (firstCard) {
      await insert(
        admin,
        "fuel_card_handovers",
        [
          { action: "returned", employee: firstCard.holder.id, back: flexBack + 1 },
          { action: "issued", employee: emp("F-13").id, back: flexBack },
          { action: "returned", employee: emp("F-13").id, back: 92 },
          { action: "issued", employee: firstCard.holder.id, back: 91 },
        ].map((h) => ({
          organization_id: firstCard.org,
          card_id: firstCard.id,
          action: h.action,
          employee_id: h.employee,
          occurred_on: D(-h.back),
          note: "",
          recorded_by: ownerUserId,
        })),
        "first card journal",
      );
    }
    // Журнал «с историей»: даты позже всех выдач выше (триггер 195: выдача не раньше последней).
    // Утеря — как `replace_fuel_card`: возврат старой и выдача новой одной операцией.
    if (lostCard && replacement) {
      const op = randomUUID();
      await insert(
        admin,
        "fuel_card_handovers",
        [
          { card: lostCard.id, action: "returned", note: "Karte verloren, bei Hoyer sperren lassen" },
          { card: replacement.id, action: "issued", note: "Ersatzkarte für die verlorene Karte" },
        ].map((h) => ({
          organization_id: lostCard.org,
          card_id: h.card,
          action: h.action,
          employee_id: lostCard.holder.id,
          occurred_on: D(-38),
          note: h.note,
          recorded_by: ownerUserId,
          operation_id: op,
        })),
        "lost card journal",
      );
    }
    // Блокировка: возврат заблокированной и выдача резервной того же дня.
    if (blockedCard && blockedCard.org === spare.org) {
      const op = randomUUID();
      await insert(
        admin,
        "fuel_card_handovers",
        [
          { card: blockedCard.id, action: "returned", note: "Karte gesperrt (PIN dreimal falsch), im Büro abgegeben" },
          { card: spare.id, action: "issued", note: "Reservekarte bis zur Entsperrung" },
        ].map((h) => ({
          organization_id: spare.org,
          card_id: h.card,
          action: h.action,
          employee_id: blockedCard.holder.id,
          occurred_on: D(-9),
          note: h.note,
          recorded_by: ownerUserId,
          operation_id: op,
        })),
        "blocked card journal",
      );
    }
    await insert(
      admin,
      "fuel_card_pins",
      cards.filter((c) => c.pin).map((c) => ({ card_id: c.id, organization_id: c.org, pin: c.pin as string, updated_by: ownerUserId })),
      "card pins",
    );
  }

  // ── Digitaler Fahrzeugschein (283): только зелёное ──
  // У каждой второй машины фирмы с водителем: оригинал в приложении и подтверждённая копия
  // у закреплённого. Остальным строки нет. Ни «ждёт подтверждения», ни QR, ни чужих копий —
  // напоминаний dfz-* на демо быть не должно.
  {
    const withDriver = vans.filter((v) => v.org === companyId && v.driver);
    const evs: Row[] = [];
    const states: Row[] = [];
    withDriver.forEach((v, i) => {
      if (i % 2 !== 0) return;
      const a = -(25 + ((i * 7) % 20));
      const base = { organization_id: v.org, vehicle_id: v.id, employee_id: null, link_sent: false, relief_until: null, note: "", source: "human", recorded_by: ownerUserId };
      evs.push(
        { ...base, kind: "qr_issued", occurred_on: D(a - 1) },
        { ...base, kind: "activated", occurred_on: D(a) },
        { ...base, kind: "copy_issued", employee_id: v.driver!.id, occurred_on: D(a + 1), link_sent: true },
        { ...base, kind: "copy_confirmed", employee_id: v.driver!.id, occurred_on: D(a + 2) },
      );
      states.push({ vehicle_id: v.id, organization_id: v.org, state: "active", qr_issued_on: D(a - 1), activated_on: D(a), invalidated_on: null, holder_note: "", note: "", updated_by: ownerUserId });
    });
    await insert(admin, "vehicle_dfz_events", evs, "dfz events");
    await insert(admin, "vehicle_dfz", states, "dfz states");
  }

  // ── Страховки: сроки и Kündigungsfrist далеко впереди ──
  {
    const policies: Row[] = [];
    const premiums: Row[] = [];
    const yearsBack = (n: number) => addMonthsClamped(today, -12 * n);
    // Hauptfälligkeit: не раньше, чем через notice + 2 месяца — Kündigungsfrist не в окне 30 дней.
    const mainDue = (noticeMonths: number, extraDays: number) => addDaysIso(addMonthsClamped(today, noticeMonths + 2), extraDays);
    const company = [
      { kind: "verkehrshaftung", insurer: "KRAVAG-LOGISTIC", number: "VH-4711", coverage: 1_000_000, required: 1_000_000, deductible: 2500, notice: 3, extra: 60, base: 6800, broker: "Oeconomia Versicherungsmakler" },
      { kind: "betriebshaftpflicht", insurer: "Allianz", number: "BH-2200", coverage: 3_000_000, required: null, deductible: 500, notice: 3, extra: 150, base: 2100, broker: "Oeconomia Versicherungsmakler" },
      { kind: "kfz_haftpflicht", insurer: "HUK-COBURG", number: "FL-9900", coverage: 50_000_000, required: null, deductible: 1000, notice: 1, extra: 200, base: 0, broker: "" },
    ];
    company.forEach((p, i) => {
      const id = randomUUID();
      policies.push({
        id,
        organization_id: companyId,
        scope: i === 2 ? "fleet" : "company",
        vehicle_id: null,
        kind: p.kind,
        insurer: p.insurer,
        policy_number: p.number,
        broker: p.broker,
        broker_contact: p.broker ? "+49 30 1234567" : "",
        coverage_amount: p.coverage,
        required_coverage: p.required,
        deductible: p.deductible,
        starts_on: yearsBack(2 + i),
        expires_on: null,
        main_due_on: mainDue(p.notice, p.extra),
        notice_months: p.notice,
        note: "",
      });
      if (p.base) {
        for (const back of [2, 1, 0]) {
          premiums.push({
            organization_id: companyId,
            policy_id: id,
            valid_from: yearsBack(back),
            amount: Math.round(p.base * (1 - back * 0.07) * 100) / 100,
            period: "year",
            note: "",
          });
        }
      }
    });
    const KINDS = ["kfz_haftpflicht", "kfz_teilkasko", "kfz_vollkasko"];
    const INSURERS = ["HUK-COBURG", "Allianz", "AXA", "R+V"];
    vans.forEach((v, i) => {
      const id = randomUUID();
      policies.push({
        id,
        organization_id: v.org,
        scope: "vehicle",
        vehicle_id: v.id,
        kind: KINDS[i % KINDS.length],
        insurer: INSURERS[i % INSURERS.length],
        policy_number: `VS-${4700 + i}-${year}`,
        broker: "",
        broker_contact: "",
        coverage_amount: null,
        required_coverage: null,
        deductible: [150, 300, 500, 1000][i % 4],
        starts_on: addDaysIso(yearsBack(1), 30 + i * 11),
        // Истекает не раньше, чем через 90 дней: окно напоминания — 60.
        expires_on: D(90 + ((i * 41) % 250)),
        main_due_on: null,
        notice_months: null,
        note: "",
      });
      premiums.push({
        organization_id: v.org,
        policy_id: id,
        valid_from: addDaysIso(yearsBack(1), 30 + i * 11),
        amount: 59 + (i % 7) * 12.5,
        period: "month",
        note: "",
      });
    });
    await insert(admin, "insurance_policies", policies, "insurance policies");
    await insert(admin, "insurance_premiums", premiums, "insurance premiums");
  }

  // ── Отпуска и больничные: год назад и год вперёд ──
  const absences = new Map<string, Set<string>>(); // employeeId → дни отсутствия
  const markAbsent = (id: string, from: string, to: string) => {
    const set = absences.get(id) ?? new Set<string>();
    for (let d = from; d <= to; d = addDaysIso(d, 1)) set.add(d);
    absences.set(id, set);
  };
  {
    const leaves: Row[] = [];
    const sick: Row[] = [];
    const workers = people.filter((p) => p !== intern);
    workers.forEach((p, i) => {
      // Четыре блока: два прошедших, два впереди (один ещё не согласован).
      const blocks = [
        { start: -330 + ((i * 17) % 60), len: 11 },
        { start: -150 + ((i * 13) % 70), len: 5 },
        { start: 35 + ((i * 19) % 90), len: 11 },
        { start: 190 + ((i * 11) % 80), len: 5 },
      ];
      blocks.forEach((b, k) => {
        const from = D(b.start);
        const to = D(b.start + b.len - 1);
        leaves.push({
          organization_id: p.org,
          employee_id: p.id,
          leave_type: "vacation",
          starts_on: from,
          ends_on: to,
          status: k === 3 && i % 3 === 0 ? "planned" : "approved",
          note: "",
          created_by: ownerUserId,
        });
        markAbsent(p.id, from, to);
      });
      // Больничный раз в полгода у каждого третьего; с 4-го дня — отметка «eAU».
      if (i % 3 === 1) {
        const len = 2 + (i % 4);
        let start = -(60 + ((i * 23) % 200));
        // Больничный не ложится на отпуск: календарь с двумя отсутствиями в один день читается как ошибка.
        while (Array.from({ length: len }, (_, k) => D(start + k)).some((d) => absences.get(p.id)?.has(d))) start -= 7;
        const from = D(start);
        const to = D(start + len - 1);
        const needsNote = len > 3;
        sick.push({
          organization_id: p.org,
          employee_id: p.id,
          starts_on: from,
          ends_on: to,
          note: "",
          created_by: ownerUserId,
          no_certificate_at: needsNote ? T(start + 3, 9) : null,
          no_certificate_by: needsNote ? ownerUserId : null,
          no_certificate_reason: needsNote ? "eau" : null,
        });
        markAbsent(p.id, from, to);
      }
    });
    // Отсутствия «сейчас» — «рабочий день» фирмы (DemoLive, по умолчанию live.ts).
    {
      const planMonday = defaultWeek(today);
      const byCodeNow = (code: string) => {
        const p = workers.find((w) => w.code === code);
        if (!p) throw new SeedError(`live: сотрудника ${code} нет в составе`);
        return p;
      };
      for (const code of live.vacationNow ?? []) {
        const p = byCodeNow(code);
        const from = addDaysIso(planMonday, -3);
        const to = addDaysIso(planMonday, 11);
        leaves.push({ organization_id: p.org, employee_id: p.id, leave_type: "vacation", starts_on: from, ends_on: to, status: "approved", note: "", created_by: ownerUserId });
        markAbsent(p.id, from, to);
      }
      for (const code of live.sickNow ?? []) {
        const p = byCodeNow(code);
        const from = D(-1) < planMonday ? D(-1) : planMonday;
        const thursday = addDaysIso(planMonday, 3);
        const to = thursday > D(1) ? thursday : D(1);
        const needsNote = daysBetween(from, to) + 1 > 3;
        sick.push({
          organization_id: p.org,
          employee_id: p.id,
          starts_on: from,
          ends_on: to,
          note: "",
          created_by: ownerUserId,
          // eAU придёт из кассы сама: больничный без скана не должен гореть напоминанием.
          no_certificate_at: needsNote ? ago(3) : null,
          no_certificate_by: needsNote ? ownerUserId : null,
          no_certificate_reason: needsNote ? "eau" : null,
        });
        markAbsent(p.id, from, to);
      }
    }
    await insert(admin, "leaves", leaves, "leaves");
    await insert(admin, "sick_leaves", sick, "sick leaves");

    // Остаток отпуска «вписан» у каждого, кроме трёх показательных (у них свои
    // строки выше) и стажёра (база отпуска — с договора, год и так известен).
    // Без этого все заведены «сегодня» при давнем договоре: в декабре перенос в
    // следующий год у всех «unbekannt», с января — «Stand bei Übernahme nicht
    // eingetragen», и демо горело бы жёлтой строкой на всю фирму (/qa 01.10).
    // Число — правдоподобный остаток на сегодня: чем ближе к концу года, тем
    // меньше; будущие отпуска этого года уже внутри (anchorForShown).
    const month = Number(today.slice(5, 7));
    const shownSet = new Set([emp("B-01").id, emp("B-03").id, emp("F-01").id]);
    const holidaysBy = new Map([
      [companyId, holidaysBetween(year, year, "BE")],
      [depotId, holidaysBetween(year, year, "BB")],
    ]);
    const anchors = workers
      .filter((p) => !shownSet.has(p.id))
      .map((p, i) => {
        const shown = Math.max(2, Math.round((28 * (12 - month)) / 12) + (i % 4));
        const personLeaves = leaves
          .filter((l) => l.employee_id === p.id)
          .map((l) => ({
            leave_type: "vacation" as const,
            status: l.status as "approved" | "planned",
            starts_on: l.starts_on as string,
            ends_on: l.ends_on as string,
          }));
        const anchor = anchorForShown(shown, personLeaves, today, {
          week: "mon_fri",
          holidays: holidaysBy.get(p.org),
          employedSince: p.since,
          contractSince: p.since,
          prorated: true,
        });
        return { organization_id: p.org, employee_id: p.id, year, ...anchor, carryover_override: null };
      });
    await insert(admin, "employee_vacation_years", anchors, "vacation anchors");
  }

  // ── Рабочее время (232): прошлый месяц водителей ──
  // Пишется напрямую служебным ключом (RLS и права на функции worktime_* ему не мешают;
  // журнал — вставки, триггер «только дописывается» их пропускает), поэтому каждый день
  // сопровождается событием журнала «day_set», а ставки и учёт — своими событиями: вкладка
  // «Журнал» посетителя не пуста. Правило демо «ничего красного»: нет дня > 10 ч, нет
  // работы без паузы, нет оклада ниже минималки и минджобера выше границы — эти случаи
  // живут в сиде пилота (scripts/seed-pilot.ts). Здесь — месяц часов 7:30–8:00, дни шаблона без
  // подтверждения, работа в воскресенье с выходным в понедельник (FREI), одобренные
  // отпуска, больничные и праздники — виртуальные дни (в таблицу не пишутся), оклад и почасовая ставка с
  // брутто, одна отменённая ставка и один сотрудник, у которого учёт не ведётся.
  {
    const monthFirstThis = `${today.slice(0, 8)}01`;
    const monthStart = addMonthsClamped(monthFirstThis, -1);
    const monthEnd = addDaysIso(monthFirstThis, -1);
    const lastDay = Number(monthEnd.slice(8, 10));
    const dateOf = (d: number) => `${monthStart.slice(0, 8)}${String(d).padStart(2, "0")}`;
    const dowOf = (d: number) => new Date(`${dateOf(d)}T00:00:00Z`).getUTCDay(); // 0 = вс
    const allDays = Array.from({ length: lastDay }, (_, i) => i + 1);
    const holidays = holidaysBetween(Number(monthStart.slice(0, 4)), Number(monthStart.slice(0, 4)), "BE");
    const workdays = allDays.filter((d) => dowOf(d) >= 1 && dowOf(d) <= 5);

    // Отпуска и больничные — растущие таблицы: страницами (readAll), а не одним запросом.
    const [leaveRead, sickRead] = await Promise.all([
      readAll<{ employee_id: string; starts_on: string; ends_on: string }>((from, to) =>
        admin
          .from("leaves")
          .select("employee_id, starts_on, ends_on")
          .eq("organization_id", companyId)
          .eq("status", "approved")
          .eq("leave_type", "vacation")
          .lt("starts_on", monthFirstThis)
          .gte("ends_on", monthStart)
          .order("starts_on")
          .order("id")
          .range(from, to),
      ),
      readAll<{ employee_id: string; starts_on: string; ends_on: string | null }>((from, to) =>
        admin
          .from("sick_leaves")
          .select("employee_id, starts_on, ends_on")
          .eq("organization_id", companyId)
          .lt("starts_on", monthFirstThis)
          .order("starts_on")
          .order("id")
          .range(from, to),
      ),
    ]);
    if (leaveRead.error) throw new SeedError(`worktime leaves: ${leaveRead.error.message}`);
    if (sickRead.error) throw new SeedError(`worktime sick leaves: ${sickRead.error.message}`);
    const leaveRows = leaveRead.data;
    const sickRows = sickRead.data;
    // Отпуска, больничные и праздники дней в таблице НЕ имеют: K/U/F виртуальные (233),
    // их выводит экран из отпусков, больничных и праздников. Сид пишет только часы
    // и коды SA/SU/WE/FREI; дни отсутствия и праздники пропускаем.
    const absentOn = (employeeId: string, date: string): boolean =>
      (sickRows ?? []).some((r) => r.employee_id === employeeId && r.starts_on <= date && (r.ends_on ?? r.starts_on) >= date) ||
      (leaveRows ?? []).some((r) => r.employee_id === employeeId && r.starts_on <= date && r.ends_on >= date);

    type WDay = { employee_id: string; work_date: string; minutes: number | null; code: string | null; source: "manual" | "template"; confirmed: boolean };
    const dayRows: WDay[] = [];
    const netByEmployee = new Map<string, number>();
    // Часы: в основном 8:00, изредка 7:30 / 7:45 — месяц не ровная линейка, но среднее ≤ 8 ч (иначе D-AVG).
    const hoursFor = (idx: number, d: number) => [450, 465][(d * 7 + idx * 13) % 5] ?? 480;
    const addDay = (p: Person, idx: number, d: number, source: "manual" | "template", code?: string) => {
      const date = dateOf(d);
      const worked = !code;
      const minutes = worked ? hoursFor(idx, d) : null;
      dayRows.push({ employee_id: p.id, work_date: date, minutes, code: code ?? null, source, confirmed: source !== "template" });
      netByEmployee.set(p.id, (netByEmployee.get(p.id) ?? 0) + (minutes ?? 0));
    };
    const regulars = companyDrivers.filter((p) => p.since && p.since < monthStart).slice(0, 10);
    const templatePerson = regulars[8];
    const sundayPerson = regulars[9];
    regulars.forEach((p, idx) => {
      const free = workdays.filter((d) => !holidays.has(dateOf(d)) && !absentOn(p.id, dateOf(d)));
      if (p === templatePerson) {
        // Дни шаблона: ввод «Заполнить будни» ещё не подтверждён.
        for (const d of free) addDay(p, idx, d, "template");
      } else if (p === sundayPerson) {
        // Работа в воскресенье, следующий понедельник — выходной (FREI).
        const sunday = allDays.find((d) => dowOf(d) === 0 && d >= 8 && d < lastDay);
        for (const d of free) addDay(p, idx, d, "manual", d === (sunday ?? -1) + 1 ? "FREI" : undefined);
        if (sunday) addDay(p, idx, sunday, "manual");
      } else {
        for (const d of free) addDay(p, idx, d, "manual");
      }
    });

    const actorName = "Demo";
    const batch = () => randomUUID();
    const snapshot = (r: WDay) => ({
      date: r.work_date,
      minutes: r.minutes,
      code: r.code,
      absent_minutes: null,
      source: r.source,
      confirmed: r.confirmed,
    });
    await insert(
      admin,
      "worktime_days",
      dayRows.map((r) => ({ ...r, organization_id: companyId, updated_by: ownerUserId })),
      "worktime days",
    );
    await insert(
      admin,
      "worktime_events",
      dayRows.map((r) => ({
        organization_id: companyId,
        kind: "day_set",
        batch_id: batch(),
        employee_id: r.employee_id,
        work_date: r.work_date,
        month: monthStart,
        before: null,
        after: snapshot(r),
        source: r.source,
        actor: ownerUserId,
        actor_name: actorName,
      })),
      "worktime day events",
    );

    // Ставки: у первого — оклад, у второго — почасовая с брутто месяца, у третьего
    // ставку внесли с опечаткой, отменили с причиной и внесли верную. Условия — с начала года.
    const yearStart = `${monthStart.slice(0, 4)}-01-01`;
    const salaried = regulars[0];
    const hourly = regulars[1];
    const corrected = regulars[2];
    // Почасовому с брутто (витрина вердикта по брутто) — часы по договору: без них
    // часы отпуска и праздника (F) не посчитать, и в месяце с праздником вердикт
    // «по брутто» превращался в «нет вердикта».
    await must(admin.from("employees").update({ weekly_hours: 40 }).eq("id", hourly.id).select("id"), "worktime hourly weekly hours");
    const terms = [
      { id: randomUUID(), p: salaried, kind: "monthly", amount_cents: 290000, voided: null as string | null },
      { id: randomUUID(), p: hourly, kind: "hourly", amount_cents: 1500, voided: null },
      { id: randomUUID(), p: corrected, kind: "hourly", amount_cents: 1100, voided: "Tippfehler im Betrag (11,00 statt 15,00 €)" },
      { id: randomUUID(), p: corrected, kind: "hourly", amount_cents: 1500, voided: null },
    ];
    await insert(
      admin,
      "employee_pay_terms",
      terms.map((t) => ({
        id: t.id,
        organization_id: companyId,
        employee_id: t.p.id,
        valid_from: yearStart,
        kind: t.kind,
        amount_cents: t.amount_cents,
        created_by: ownerUserId,
        // Одни и те же ключи у всех строк: пакетная вставка PostgREST иначе подставит NULL.
        voided_at: t.voided ? nowIso : null,
        voided_by: t.voided ? ownerUserId : null,
        void_reason: t.voided,
      })),
      "worktime pay terms",
    );
    const termEvent = (kind: string, t: (typeof terms)[number], reason: string | null) => ({
      organization_id: companyId,
      kind,
      batch_id: batch(),
      employee_id: t.p.id,
      work_date: null as string | null,
      // Событие ставки — в месяце, когда её завели (как пишет worktime_add_pay_terms):
      // в месяце valid_from оно ушло бы под сброс по сроку раньше времени.
      month: monthFirstThis,
      before: null,
      after: { id: t.id, valid_from: yearStart, kind: t.kind, amount_cents: t.amount_cents },
      reason,
      actor: ownerUserId,
      actor_name: actorName,
    });
    await insert(
      admin,
      "worktime_events",
      [
        ...terms.map((t) => termEvent("pay_terms_added", t, null)),
        ...terms.filter((t) => t.voided).map((t) => termEvent("pay_terms_voided", t, t.voided)),
      ],
      "worktime pay events",
    );

    // Брутто месяца у почасового (16 €/ч с надбавками) и дата выплаты фирмы — 15-е.
    const grossCents = Math.round(((netByEmployee.get(hourly.id) ?? 0) / 60) * 1600);
    const paidOn = `${monthFirstThis.slice(0, 8)}15`;
    await insert(
      admin,
      "worktime_employee_months",
      [{ organization_id: companyId, employee_id: hourly.id, month: monthStart, gross_cents: grossCents }],
      "worktime employee month",
    );
    await insert(
      admin,
      "worktime_months",
      [{ organization_id: companyId, month: monthStart, paid_on: paidOn }],
      "worktime month",
    );

    // Офис: оклад выше порога MiLoDokV — учёт не ведётся.
    const notTracked = emp("B-03");
    const trackReason = "Monatsgehalt über der Schwelle der MiLoDokV";
    await insert(
      admin,
      "worktime_employee_settings",
      [{ organization_id: companyId, employee_id: notTracked.id, tracking: false, reason: trackReason }],
      "worktime settings",
    );
    await insert(
      admin,
      "worktime_events",
      [
        {
          organization_id: companyId,
          kind: "employee_month_set",
          batch_id: batch(),
          employee_id: hourly.id,
          work_date: null,
          month: monthStart,
          before: null,
          after: { gross_cents: grossCents, paid_on: null, note: null, added_manually: false },
          actor: ownerUserId,
          actor_name: actorName,
        },
        {
          organization_id: companyId,
          kind: "month_set",
          batch_id: batch(),
          employee_id: null,
          work_date: null,
          month: monthStart,
          before: null,
          after: { paid_on: paidOn },
          actor: ownerUserId,
          actor_name: actorName,
        },
        {
          organization_id: companyId,
          kind: "settings_set",
          batch_id: batch(),
          employee_id: notTracked.id,
          work_date: null,
          month: monthFirstThis,
          before: { tracking: true, reason: null },
          after: { tracking: false, reason: trackReason },
          reason: trackReason,
          actor: ownerUserId,
          actor_name: actorName,
        },
      ],
      "worktime misc events",
    );
  }

  // ── Tourenplanung: каждую дыру в турах закрывает FLEX, стажёр едет вторым ──
  let openTourDays = 0;
  {
    const planRows: Row[] = [];
    const planMonday = defaultWeek(today);
    // Витрина: один день недели плана, где одна дыра намеренно остаётся открытой.
    const openDay = live.openWeekday ? addDaysIso(planMonday, live.openWeekday - 1) : null;
    let leftOpen = false;
    for (let n = -63; n <= 126; n++) {
      const day = addDaysIso(planMonday, n);
      const wd = weekday(day);
      if (wd === 0 || wd === 6) continue;
      for (const orgId of [companyId, depotId]) {
        const flex = people.filter((p) => p.org === orgId && p.flex);
        const used = new Set<string>();
        for (const t of tours.filter((x) => x.org === orgId && x.driver)) {
          if (!absences.get((t.driver as Person).id)?.has(day)) continue;
          if (day === openDay && orgId === companyId && !leftOpen) {
            leftOpen = true;
            openTourDays++;
            continue;
          }
          const sub = flex.find((f) => !used.has(f.id) && !absences.get(f.id)?.has(day));
          if (!sub) {
            openTourDays++;
            continue;
          }
          used.add(sub.id);
          planRows.push({ organization_id: orgId, plan_date: day, tour_id: t.id, employee_id: sub.id, kind: "replacement", with_employee_id: null, created_by: ownerUserId });
        }
      }
      // Стажёр ездит вторым с Mihai (T1) — с первого дня практики и две недели вперёд.
      const mentor = emp("F-01");
      if (day >= D(-INTERN_DAYS) && day <= D(14) && !absences.get(mentor.id)?.has(day)) {
        planRows.push({ organization_id: companyId, plan_date: day, tour_id: null, employee_id: intern.id, kind: "intern", with_employee_id: mentor.id, created_by: ownerUserId });
      }
    }
    await insert(admin, "tour_plan_entries", planRows, "tour plan");

    // ── Дни курьеров FLEX (245): рабочие дни прошлого и текущего месяца до сегодня ──
    // Три FLEX головной локации: у каждого свой круг видов (тур, своё депо, другое
    // место, Frei). Дни, когда курьер в отпуске, на больничном или сидит на туре
    // заменой, пропускаем — там «ведёт тур» и отсутствие читаются из своих таблиц.
    // У второго курьера последние три прошедших дня остаются пустыми: «не заполнено».
    // Разнородные строки вставляются раздельно по видам: пакет PostgREST подставил бы
    // NULL там, где у строки нет ключа.
    {
      const couriers = people.filter((p) => p.org === companyId && p.flex);
      const prevFirst = addMonthsClamped(`${today.slice(0, 8)}01`, -1);
      const holidaysNear = holidaysBetween(year - 1, year + 1, "BE");
      const isWorkday = (d: string) => weekday(d) >= 1 && weekday(d) <= 5 && !holidaysNear.has(d);
      const busy = new Set(planRows.map((r) => `${r.employee_id}|${r.plan_date}`));
      const workDays: string[] = [];
      for (let d = prevFirst; d <= today; d = addDaysIso(d, 1)) if (isWorkday(d)) workDays.push(d);
      const free = (p: Person, d: string) => !absences.get(p.id)?.has(d) && !busy.has(`${p.id}|${d}`);

      const helpPool = tours.filter((t) => t.org === companyId && t.driver);
      /** Тур, на котором в этот день есть водитель (иначе «помогает» некому). */
      const helpTour = (day: string, from: number) => {
        for (let i = 0; i < helpPool.length; i++) {
          const t = helpPool[(from + i) % helpPool.length];
          if (!absences.get((t.driver as Person).id)?.has(day)) return t;
        }
        return null;
      };

      type Slot = "own" | "help" | "potsdam" | "koeln" | "duesseldorf" | "frei";
      const CYCLES: Slot[][] = [
        ["own", "help", "own", "potsdam", "own", "help", "frei"],
        ["koeln", "koeln", "own", "duesseldorf", "help", "own", "koeln"],
        ["help", "help", "own", "potsdam", "own", "help", "koeln"],
      ];
      const NOTES = ["Abholung 6:30 Uhr", "Paletten für Köln mitnehmen", "Übergabe an Dispo um 15 Uhr"];
      // Названия локаций — как в location_name / name организаций выше.
      const OWN_DEPOT = "Berlin-Spandau";
      const POTSDAM = "Potsdam";

      const gapDays = new Set(couriers[1] ? workDays.filter((d) => d < today && free(couriers[1], d)).slice(-3) : []);

      const byKind: Record<"tour_help" | "own_depot" | "place" | "free_text" | "frei" | "note", Row[]> = {
        tour_help: [],
        own_depot: [],
        place: [],
        free_text: [],
        frei: [],
        note: [],
      };
      const base = (p: Person, day: string, note = "") => ({ organization_id: companyId, plan_date: day, employee_id: p.id, note });

      couriers.forEach((p, ci) => {
        const cycle = CYCLES[ci % CYCLES.length];
        let k = 0;
        for (const day of workDays) {
          if (absences.get(p.id)?.has(day)) continue;
          if (busy.has(`${p.id}|${day}`)) {
            // Ведёт тур заменой — назначение не нужно, но о дне можно оставить заметку.
            if (k % 2 === 0) byKind.note.push({ ...base(p, day, "Hat die Tour vertreten, Schlüssel bei der Dispo"), kind: "note", label: "" });
            k++;
            continue;
          }
          if (gapDays.has(day) && ci === 1) continue;
          const slot = cycle[k % cycle.length];
          const note = k % 5 === 1 ? NOTES[k % NOTES.length] : "";
          k++;
          const tour = slot === "help" ? helpTour(day, k + ci * 3) : null;
          if (tour) {
            byKind.tour_help.push({ ...base(p, day, note), kind: "tour_help", tour_id: tour.id, label: tour.number });
          } else if (slot === "frei") {
            byKind.frei.push({ ...base(p, day, note), kind: "frei", label: "" });
          } else if (slot === "potsdam") {
            byKind.place.push({ ...base(p, day, note), kind: "other_place", place_org_id: depotId, label: POTSDAM });
          } else if (slot === "koeln" || slot === "duesseldorf") {
            byKind.free_text.push({ ...base(p, day, note), kind: "other_place", label: slot === "koeln" ? "Depot Köln" : "Depot Düsseldorf" });
          } else {
            byKind.own_depot.push({ ...base(p, day, note), kind: "own_depot", place_org_id: companyId, label: OWN_DEPOT });
          }
        }
      });

      // Один однодневный Urlaub вперёд — на рабочий день, где курьер свободен; к нему
      // заметка «только заметка» (отпуск и заметка к дню живут рядом).
      const urlaubber = couriers[0];
      if (urlaubber) {
        let day = D(7);
        while (!(isWorkday(day) && free(urlaubber, day))) day = addDaysIso(day, 1);
        await insert(
          admin,
          "leaves",
          [{ organization_id: companyId, employee_id: urlaubber.id, leave_type: "vacation", starts_on: day, ends_on: day, status: "approved", note: "", created_by: ownerUserId }],
          "courier one-day leave",
        );
        markAbsent(urlaubber.id, day, day);
        byKind.note.push({ ...base(urlaubber, day, "Brückentag, mit der Dispo abgestimmt"), kind: "note", label: "" });
      }

      for (const [what, rows] of Object.entries(byKind)) await insert(admin, "courier_day_entries", rows, `courier days ${what}`);
    }
  }

  // ── Инструктажи: пять обязательных тем, подписаны всеми, следующий раунд далеко ──
  {
    type Plan = { org: string; category: BriefingCategory; variant: "" | "driver" | "workshop" | "office"; roles: JobRole[]; people: Person[]; back: number; mode: "roles" | "people" };
    const plans: Plan[] = [];
    for (const [orgId, staff, back] of [
      [companyId, companyStaff.filter((p) => p !== intern), 120],
      [depotId, depotStaff, 150],
    ] as const) {
      const groups = new Map<string, Person[]>();
      for (const p of staff) {
        const v = variantForJobRole(p.role);
        groups.set(v, [...(groups.get(v) ?? []), p]);
      }
      for (const [variant, group] of groups) {
        plans.push({
          org: orgId,
          category: "gesamtunterweisung",
          variant: variant as Plan["variant"],
          roles: [...new Set(group.map((p) => p.role))],
          people: group,
          back,
          mode: "roles",
        });
      }
      for (const category of ["datenschutz", "gleichbehandlung", "ausweispflicht"] as BriefingCategory[]) {
        plans.push({ org: orgId, category, variant: "", roles: [...new Set(staff.map((p) => p.role))], people: staff, back: back + 5, mode: "roles" });
      }
      const drivers = staff.filter((p) => p.role === "driver");
      // Вариант «driver» — как у темы библиотеки (groups.ts): с пустым вариантом у записи нет
      // немецкого названия, и в списке она стояла сырым ключом «fahrer_jahresunterweisung».
      plans.push({ org: orgId, category: "fahrer_jahresunterweisung", variant: "driver", roles: ["driver"], people: drivers, back: back - 30, mode: "roles" });
    }
    // Стажёр: вводный инструктаж в первый день практики — поимённая ведомость.
    for (const category of ["gesamtunterweisung", "datenschutz", "gleichbehandlung", "ausweispflicht"] as BriefingCategory[]) {
      plans.push({
        org: companyId,
        category,
        variant: category === "gesamtunterweisung" ? "driver" : "",
        roles: ["driver"],
        people: [intern],
        back: INTERN_DAYS,
        mode: "people",
      });
    }
    const withIds = plans.map((p) => ({ ...p, id: randomUUID() }));
    await insert(
      admin,
      "staff_briefings",
      withIds.map((p) => ({
        id: p.id,
        organization_id: p.org,
        category: p.category,
        title: germanTitle(p.category, p.variant),
        content_summary: "",
        briefing_date: D(-p.back),
        duration_minutes: p.category === "gesamtunterweisung" ? 60 : 30,
        instructor_name: ownerName,
        instructor_role: "Geschäftsführer",
        job_roles: p.roles,
        delivery_mode: "praesenz",
        status: "draft",
        created_by: ownerUserId,
        participant_mode: p.mode,
        variant: p.variant,
      })),
      "briefings",
    );
    const participants = withIds.flatMap((b) =>
      b.people.map((p) => ({ id: randomUUID(), briefing: b, person: p })),
    );
    await insert(
      admin,
      "staff_briefing_participants",
      participants.map((x) => ({
        id: x.id,
        organization_id: x.briefing.org,
        briefing_id: x.briefing.id,
        employee_id: x.person.id,
        job_role: x.person.role,
        status: "pending",
        cycle_months: 12,
      })),
      "briefing participants",
    );
    // Подпись каждого участника — файл в папке ведомости (сторож 200 проверяет путь).
    const sigByBriefing = new Map<string, string[]>();
    for (const b of withIds) {
      const paths = [0, 1, 2].map((k) => `${b.org}/briefing/${b.id}/demo-${k}.png`);
      sigByBriefing.set(b.id, paths);
      paths.forEach((path, k) => signatureFiles.push({ path, wave: k }));
    }
    await uploadSignatures(admin, signatureFiles);
    await pool(participants, 12, async (x) => {
      const paths = sigByBriefing.get(x.briefing.id) as string[];
      const k = x.person.name.length % paths.length;
      await must(
        admin
          .from("staff_briefing_participants")
          .update({
            status: "signed",
            signer_name: x.person.name,
            signature_path: paths[k],
            signed_at: T(-x.briefing.back, 9),
            confirm_locale: "de",
          })
          .eq("id", x.id),
        "briefing signature",
      );
    });
    await pool(withIds, 8, async (b) => {
      await must(
        admin.from("staff_briefings").update({ status: "closed", held_at: T(-b.back, 9) }).eq("id", b.id),
        "briefing close",
      );
    });
  }

  // ── ДТП и штрафы: всё закрыто — страховой сообщено, штрафы оплачены ──
  {
    const a1 = van("B-DT 2008");
    const a2 = van("B-DT 2011");
    // Первое ДТП — витринное полное дело (seed-accident-case.ts), id нужен заранее.
    const showcaseId = randomUUID();
    await insert(
      admin,
      "accidents",
      [
        { v: a1, back: 118, fault: "third_party", text: "Beim Abbiegen von einem Pkw seitlich touchiert, Spiegel und Kotflügel links beschädigt.", place: "Heerstraße / Am Postfenn, 14052 Berlin", other: "B-KL 4412", insurer: 1450, company: 0, deductible: null as number | null },
        { v: a2, back: 262, fault: "ours", text: "Beim Rückwärtsfahren an der Laderampe gegen Poller gestoßen, Stoßfänger hinten eingedrückt.", place: "Depot Berlin-Spandau, Rampe 4", other: "", insurer: 900, company: 500, deductible: 500 },
      ].map((a) => ({
        id: a.v === a1 ? showcaseId : randomUUID(),
        organization_id: companyId,
        vehicle_id: a.v.id,
        occurred_at: T(-a.back, 10),
        driver_id: (a.v.driver as Person).id,
        driver_source: "assignment",
        location_text: a.place,
        description: a.text,
        police_called: a.fault === "third_party",
        police_case_number: a.fault === "third_party" ? "PK 0412/26" : "",
        other_name: a.other ? "Jens Krüger" : "",
        other_insurer: a.other ? "DEVK" : "",
        other_plate: a.other,
        fault: a.fault,
        deductible: a.deductible,
        insurer_amount: a.insurer,
        company_amount: a.company,
        insurer_reported_on: D(-a.back + 1),
        settled_on: D(-a.back + 34),
        // «Фото нет» — только у второго: оно показывает это состояние, у первого снимки есть.
        no_photos_at: a.v === a1 ? null : T(-a.back + 1, 9),
        no_photos_by: a.v === a1 ? null : ownerUserId,
        no_photos_reason: a.v === a1 ? null : "Fotos liegen beim Versicherer",
        created_by: ownerUserId,
      })),
      "accidents",
    );
    await seedDemoAccidentCase(admin, {
      orgId: companyId,
      accidentId: showcaseId,
      vehicleId: a1.id,
      driverId: (a1.driver as Person).id,
      driverName: (a1.driver as Person).name,
      ownerUserId,
      ownerName,
      now,
      back: 118,
      timezone: DEMO_TIMEZONE,
    });
    await insert(
      admin,
      "fines",
      [
        { plate: "B-DT 2002", back: 44, kind: "speed", amount: 30, authority: "Polizei Berlin — Bußgeldstelle", charged: true },
        { plate: "B-DT 2006", back: 97, kind: "parking", amount: 25, authority: "Bezirksamt Spandau", charged: false },
        { plate: "B-DT 2009", back: 163, kind: "speed", amount: 70, authority: "Zentrale Bußgeldstelle Brandenburg", charged: true },
        { plate: "P-DT 3001", back: 210, kind: "red_light", amount: 90, authority: "Landeshauptstadt Potsdam", charged: true },
      ].map((f, i) => {
        const v = van(f.plate);
        return {
          organization_id: v.org,
          vehicle_id: v.id,
          occurred_at: T(-f.back, 9),
          kind: f.kind,
          amount: f.amount,
          authority: f.authority,
          case_number: `${880_000 + i * 7_331}.${year}`,
          received_on: D(-f.back + 12),
          hearing_due_on: D(-f.back + 19),
          payment_due_on: D(-f.back + 40),
          driver_id: (v.driver as Person).id,
          driver_source: "assignment",
          forwarded_on: D(-f.back + 14),
          paid_on: D(-f.back + 30),
          charged_to_driver: f.charged,
          charged_amount: f.charged ? f.amount : null,
          note: "",
          created_by: ownerUserId,
        };
      }),
      "fines",
    );
  }

  // ── Marktzugang: зарегистрированы в BNetzA, все справки свежие ──
  {
    const directorId = randomUUID();
    const bnetzaDoc = randomUUID();
    await must(
      admin.from("ma_directors").insert({
        id: directorId,
        organization_id: companyId,
        full_name: ownerName,
        since: "2019-03-01",
        fz_ordered_on: D(-70),
      }),
      "ma director",
    );
    const doc = (doc_type: string, issuedBack: number | null, over: Row = {}) => ({
      id: randomUUID(),
      organization_id: companyId,
      doc_type,
      instance_key: null as string | null,
      label: "",
      issued_on: issuedBack == null ? null : D(-issuedBack),
      valid_until: null as string | null,
      note: "",
      issuer_name: "",
      status: "ok",
      confirmed_at: nowIso,
      confirmed_by: ownerUserId,
      created_by: ownerUserId,
      ...over,
    });
    const kassenCodes = ["AOK_NORDOST", "TK", "BARMER"];
    await insert(
      admin,
      "ma_documents",
      [
        doc("BNETZA_AV", 210, { id: bnetzaDoc, note: "Eingangsbestätigung BNetzA" }),
        doc("GEWERBE", 1500),
        doc("SCHULDNER", 25),
        doc("STEUER_FA", 30),
        doc("STEUER_GEMEINDE", 30, { instance_key: "Berlin" }),
        doc("STEUER_GEMEINDE", 32, { instance_key: "Potsdam" }),
        doc("STEUER_FA_VERTRETER", 30, { instance_key: directorId }),
        doc("STRAF_ERKL", 200),
        doc("BRIEFBOGEN", 400),
        doc("BONITAET", 60),
        doc("HRA", 35),
        doc("GZR", 40),
        doc("FZ_FRACHTFUEHRER", 60, { instance_key: directorId }),
        doc("VORSTEUER", 300),
        doc("UBB_BG_QUAL", 50, { valid_until: D(300) }),
        doc("IHK", 40),
        doc("EIGENERKL_PQ", 45),
        doc("PQ_CERT", 120, { valid_until: D(330) }),
        ...kassenCodes.map((k, i) => doc("UB_KK", 20 + i * 3, { instance_key: k })),
        doc("BETRIEBSHAFTPFLICHT", 200, { valid_until: D(160) }),
        doc("VERKEHRSHAFTPFLICHT", 200, { valid_until: D(280) }),
      ],
      "ma documents",
    );
    await must(
      admin.from("ma_company_profiles").insert({
        organization_id: companyId,
        legal_form: "GmbH",
        legal_name: "KEPwise Demo Transport GmbH",
        hr_registered: true,
        hr_number: "HRB 24188",
        hr_court: "Amtsgericht Charlottenburg",
        street: "Gewerbestraße 8",
        postal_code: "13597",
        city: "Berlin",
        homepage: "www.kepwise.de",
        branches: [],
        clients: ["GLS"],
        legal_form_code: "gmbh",
        betriebsnummer: "12345678",
        steuernummer: "27/123/45678",
        ust_id: "DE123456789",
        ihk_ident: "IHK-B-4471",
        bg_number: "BGV-0815-4471",
        pq_reg_nr: "PQ-KEP-2026-0412",
        pq_next_check_on: D(240),
        has_employees: "yes",
        bnetza_route: "documents",
        elster_ready: true,
        contact_name: ownerContactName,
        contact_function: "Geschäftsführer",
        contact_phone: "+49 30 000 00 00",
        contact_email: "info@kepwise.invalid",
        bnetza_status: "registered",
        bnetza_applied_on: D(-210),
        bnetza_registered_on: D(-150),
        bnetza_stammnummer: "812345",
        bnetza_customer_reported_on: D(-145),
        bnetza_confirmation_doc_id: bnetzaDoc,
      }),
      "ma profile",
    );
    await insert(
      admin,
      "ma_registration_events",
      [
        { status: "submitted", back: 210, note: "Antrag über das BNetzA-Portal gestellt" },
        { status: "registered", back: 150, note: "Eintrag bestätigt" },
      ].map((e) => ({
        organization_id: companyId,
        status: e.status,
        happened_on: D(-e.back),
        stammnummer: "812345",
        note: e.note,
        recorded_by: ownerUserId,
        recorded_at: T(-e.back, 10),
      })),
      "ma registration events",
    );
    await must(
      admin.from("ma_subcontractors").insert({
        organization_id: companyId,
        name: "Flink Kurier UG",
        address: "Hansastr. 8, 12349 Berlin",
        drivers_count: 4,
        pq_reg_nr: "PQ-KEP-2025-1180",
      }),
      "ma subcontractor",
    );
    await must(
      admin.from("ma_turnover").insert({
        organization_id: companyId,
        year: year - 1,
        subcontractor_id: null,
        total_eur: 1_240_000,
        kep_eur: 1_180_000,
      }),
      "ma turnover",
    );
  }

  // ── Чат компании: объявления владельца за последние дни ──
  {
    const MESSAGES = [
      { back: 6, h: 6, text: "Guten Morgen zusammen! Ab Montag gilt die neue Rampenbelegung im Depot — Plan hängt am Schwarzen Brett." },
      { back: 5, h: 13, text: "Bitte denkt an die Abfahrtkontrolle: Warnweste und Verbandkasten gehören ins Fahrzeug, nicht ins Spind." },
      { back: 3, h: 7, text: "Tour T7 übernimmt diese Woche Ionuț, Piotr ist im Urlaub." },
      { back: 2, h: 15, text: "Die neuen Winterreifen sind da. Werkstatt meldet sich wegen der Termine." },
      { back: 1, h: 6, text: "Unterweisung Ladungssicherung ist für alle Fahrer erledigt — danke! Protokolle liegen in KEPwise." },
      { back: 0, h: 5, text: "Heute starker Regen angesagt: Pakete bitte trocken zustellen, Kartons nicht draußen abstellen." },
    ];
    const rows = MESSAGES.map((m) => ({
      id: randomUUID(),
      organization_id: companyId,
      author_id: ownerUserId,
      client_id: randomUUID(),
      body: m.text,
      // Сегодняшнее сообщение — не в будущем относительно момента сева.
      created_at: m.back === 0 ? ago(2) : T(-m.back, m.h),
    }));
    await insert(admin, "company_chat_messages", rows, "chat messages");
    const last = rows[rows.length - 1];
    await must(
      admin.from("company_chat_reads").upsert({
        organization_id: companyId,
        user_id: visitorUserId,
        last_read_message_at: last.created_at,
        last_read_message_id: last.id,
      }),
      "chat reads",
    );
  }

  // ── Топливо по Hoyer и отметки «Использования машин» — в конце: раскладка заправок
  // обходит отпуска, больничные и акты передачи, засеянные выше ──
  const fuel = await seedDemoFuel(admin, { companyId, depotId, ownerUserId, now, timezone: DEMO_TIMEZONE });

  // ── Уведомления (сервисные — от триггеров) прочитаны: спокойный колокольчик ──
  for (const orgId of [companyId, depotId]) {
    await must(
      admin.from("notifications").update({ is_read: true }).eq("organization_id", orgId).eq("is_read", false),
      "notifications read",
    );
  }

  return { yellowPlanned, openTourDays, fuel, repairsSeeded };
}
