// src/lib/demo/seed-fuel.ts — топливо демо по выписке и счёту Hoyer (151/168/176) и ручные
// отметки дня машины (217) для «Использования машин».
//
// Зачем: без этого блока экраны «Заправки», «Цены», «Аудит», «Аналитика», журнал выписок
// и заправки в карточке карты на демо пустые — модуль, ради которого фирмы и берут
// KEPwise, выглядел бы ненастроенным. Здесь живой год: выписка Umsatzliste за каждый
// месяц, договорные цены по половинам счёта, счёт Hoyer (PDF) за последнюю закрытую
// половину, сведённый в ноль.
//
// Решения владельца для демо (шапка seed.ts) держит так:
//   * ПРАВИЛО «НИЧЕГО КРАСНОГО» СНЯТО ВЛАДЕЛЬЦЕМ 10.11 («каждый раздел показывает все свои
//     статусы, посетитель видит, на что сможет смотреть»). Не возвращать: аудит «чистым» —
//     это пустой экран находок, а раздел «Mehrverbrauch» реестра карт без единой карты.
//     Что демо показывает теперь (всё — формой данных, а не вставкой готовых находок: их
//     считает тот же `recomputeFindings`, что после загрузки выписки):
//       – перерасход: две машины (OVER_NORM_PLAN) жгут выше нормы больше допуска 15 % —
//         они в фильтре «Mehrverbrauch» реестра карт и дают находки нормы (N);
//       – несколько живых заправок поверх раскладки (PLANTED): воскресенье, праздник, две
//         подряд по одной карте, ночь, заправка у передачи (правила A4, A5, A1, A6, A7);
//       – решения: находки закрытых месяцев решены всеми тремя статусами приложения (ok,
//         wrong_vehicle, violation) с короткой заметкой по-немецки; в последнем завершённом
//         и идущем месяце остаются 2–4 открытые (`resolveDemoFindings`). Закрытые месяцы
//         закрыты по-настоящему: их находок без решения нет, иначе экран показал бы их
//         как «открыт снова»;
//       – итог месяца (12.11, OPEN 36, раунд 2): год работы почти чистый, а последние три
//         закрытых месяца показывают главные блоки итога — один водитель три месяца подряд
//         заправляется ночью (A6 → «нарушение», повтор 1, 2, 3), в последнем закрытом к нему
//         добавляется перерасход Крафтера 2003 (N → «нарушение», «Перерасход, оценка»), рядом
//         «не та машина» (A1) и «в порядке» (A7, N) — все три исхода;
//     привязка по-прежнему полная: аудит «готов» (все заправки привязаны, у каждой машины
//     точки одометра), счёт Hoyer сведён в ноль;
//   * литры месяца = пробег между месячными точками журнала одометра × норма машины,
//     90–98 % нормы, у машин из OVER_NORM_PLAN — выше (`monthlyKm`, `monthFactor`): ручных месячных строк `fuel_entries` демо больше не
//     создаёт — аудит ведётся по месяцам выписки (спек аудита по месяцам, § 6);
//   * обычная заправка — только в будни 06:00–15:59 по Берлину (окно правила «вне часов» 05–19,
//     и раньше месячной точки одометра 15:00 UTC: литры месяца ложатся в свой интервал),
//     не в праздник земли, не в отпуск/больничный водителя, не в день акта передачи машины
//     (правило «заправка у передачи», ±2 ч), раз в сутки на карту, 25–68 л при баке 75 (заказные находки PLANTED — исключение по замыслу);
//   * привязка (карта → держатель → машина → цена) считается ТЕМ ЖЕ резолвером, что у
//     импорта (`resolveTransaction` + `loadResolveContext`), а не руками; после вставки —
//     контрольный `recomputeTransactions`: он обязан не найти, что менять.
//   * топливо одно на фирму (230): станции, цены, выписки, заправки, счёт и находки — под
//     ГОЛОВОЙ (`companyId`), и машин Potsdam тоже. База отклоняет строку топлива с id депо
//     (`fuel_data_head_only`), и ночной сброс упал бы. Заправки машин депо по-прежнему
//     ссылаются на машины и карты депо: машины и карты остаются в локациях. Выписка и счёт
//     — одни на фирму за период, как их и присылает Hoyer.
//
// Все даты — от `now` в поясе фирмы. Однородные строки — пачками, без fs и process.exit:
// работает внутри функции Vercel, служебный клиент приходит параметром.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash, randomUUID } from "node:crypto";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import { addDaysIso } from "@/lib/marktzugang/dates";
import { holidaysBetween } from "@/lib/scheduling/holidays";
import { readAll } from "@/lib/supabase/paged";
import { invoicePeriodFor } from "@/lib/fuel-audit/period";
import type { MonthCloseDetails } from "@/lib/fuel-audit/month";
import { ACCEPTED_HALF_DIFF, addMonths, demoMonthPlan, lastFinishedMonth } from "@/lib/fuel-audit/seed-months";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { loadResolveContext } from "@/lib/fuel-audit/query";
import { resolveTransaction, type ResolveContext, type Resolved } from "@/lib/fuel-audit/resolve";
import { recomputeTransactions, type RecomputeClient } from "@/lib/fuel-audit/recompute-server";
import { recomputeFindings } from "@/lib/fuel-audit/findings-server";
import { cleanReason, closeEventDetails } from "@/lib/fuel-audit/month-actions";
import type { MonthSummarySnapshot } from "@/lib/fuel-audit/month-summary";
import { seedMonthClosings } from "@/lib/fuel-audit/month-summary-seed-server";
import { demoStoryRoles, storyRoleBack } from "./summary-story";
import type { FederalState } from "@/types/database";

type Admin = SupabaseClient;
type Row = Record<string, unknown>;

class SeedFuelError extends Error {}

async function must<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new SeedFuelError(`${what}: ${error.message}`);
  return data;
}

async function insert(admin: Admin, table: string, rows: Row[], what = table): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    await must(admin.from(table).insert(rows.slice(i, i + 500)), `${what} insert`);
  }
}

// ── Чистая часть (seed-fuel.test.ts) ─────────────────────────────────────────

/** Провайдер выписки — как пишет импорт (карты в реестре — «Hoyer», резолвер сравнивает без регистра). */
export const PROVIDER = "hoyer";
/** Литры одной заправки, в сотых: не «долив на глазок» (правило 15 л) и с запасом до бака 75 л. */
export const LITERS_MIN = 2_500;
export const LITERS_MAX = 6_800;
const LITERS_TARGET = 4_800;
/** Окно заправки по Берлину: 06:00–15:59 (см. шапку). */
const HOUR_FROM = 6;
const HOURS = 10;

/** Детерминированное число 0…1 из частей (id машины, день): разброс без Math.random, повторяемый в тесте. */
export function hash01(...parts: Array<string | number>): number {
  return createHash("sha1").update(parts.join("|")).digest().readUInt32BE(0) / 2 ** 32;
}

/**
 * Сколько заправок разложить на месяц: около 48 л каждая, каждая в 25–68 л, не больше
 * доступных дней. `null` — так не разложить (литров меньше одной заправки или дней мало).
 */
export function refuelCount(totalCents: number, availableDays: number): number | null {
  const min = Math.ceil(totalCents / LITERS_MAX);
  const max = Math.min(Math.floor(totalCents / LITERS_MIN), availableDays);
  if (min < 1 || min > max) return null;
  return Math.min(max, Math.max(min, Math.round(totalCents / LITERS_TARGET)));
}

/**
 * Литры по заправкам в сотых: сумма ровно `totalCents`, каждая в [LITERS_MIN, LITERS_MAX].
 * `jitter(j)` ∈ [−1, 1] — разброс ±20 % вокруг среднего; не уложились в границы —
 * ровная раскладка (она укладывается всегда, раз `refuelCount` дал `n`).
 */
export function splitLiters(totalCents: number, n: number, jitter: (j: number) => number): number[] {
  const weights = Array.from({ length: n }, (_, j) => 1 + 0.2 * Math.max(-1, Math.min(1, jitter(j))));
  const sum = weights.reduce((a, b) => a + b, 0);
  const out = weights.map((w) => Math.floor((totalCents * w) / sum));
  out[n - 1] += totalCents - out.reduce((a, b) => a + b, 0);
  if (out.every((c) => c >= LITERS_MIN && c <= LITERS_MAX)) return out;
  const even = Array.from({ length: n }, () => Math.floor(totalCents / n));
  even[n - 1] += totalCents - even.reduce((a, b) => a + b, 0);
  return even;
}

/** `n` элементов, равномерно по списку (середины n равных отрезков). */
export function pickEvenly<T>(items: readonly T[], n: number): T[] {
  if (n <= 0 || items.length === 0) return [];
  if (n >= items.length) return [...items];
  return Array.from({ length: n }, (_, j) => items[Math.floor(((j + 0.5) * items.length) / n)]);
}

/** Половины счёта (1–15 / 16–конец), накрывающие [from, to] включительно. */
export function halvesCovering(from: string, to: string): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  for (let h = invoicePeriodFor(from); h.from <= to; h = invoicePeriodFor(addDaysIso(h.to, 1))) out.push(h);
  return out;
}

/** Последняя ЗАКРЫТАЯ половина счёта: та, что кончилась до сегодняшней. */
export function lastClosedHalf(today: string): { from: string; to: string } {
  return invoicePeriodFor(addDaysIso(invoicePeriodFor(today).from, -1));
}

/**
 * Договорная нетто-цена дизеля половины `k` (0 — самая старая): 1,41–1,50 €/л с мягкой
 * волной и лёгким ростом к сегодняшнему дню, четыре знака, как в договоре Hoyer.
 */
export function contractNetPrice(k: number): number {
  const p = 1.445 + 0.03 * Math.sin(k * 0.55) + 0.0007 * k;
  return Math.round(Math.min(1.52, Math.max(1.38, p)) * 10_000) / 10_000;
}

/** На сколько месяцев `month` («ГГГГ-ММ…») старше месяца `today`: 0 — идущий, 1 — последний завершённый. */
export function monthsBack(month: string, today: string): number {
  const idx = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  return idx(today) - idx(month);
}

/**
 * Машины, которые жгут выше нормы (решение владельца 10.11): множитель к норме по месяцам
 * назад (0 — идущий месяц). Допуск «Mehrverbrauch» и находки нормы — 15 % (`norm_tolerance_percent`),
 * поэтому в последнем завершённом месяце (back 1) множитель обязан быть заметно выше 1,15:
 * реестр карт судит именно по нему. Крафтер 2003 — самая старая машина, расход растёт с лета;
 * Крафтер 2008 только-только перешагнул допуск. Остальные — 90–98 % нормы.
 */
export const OVER_NORM_PLAN: Record<string, ReadonlyArray<{ back: number; from: number; to: number }>> = {
  // Крафтер 2003 выше допуска и в ПОСЛЕДНЕМ ЗАКРЫТОМ месяце (back 2): решённая «нарушением»
  // находка нормы даёт итогу месяца «Перерасход, оценка» (заказ 12.11, OPEN 36, раунд 2).
  "B-DT 2003": [
    { back: 0, from: 1.06, to: 1.09 },
    { back: 1, from: 1.2, to: 1.24 },
    { back: 2, from: 1.2, to: 1.24 },
    { back: 3, from: 1.04, to: 1.07 },
  ],
  "B-DT 2008": [
    { back: 1, from: 1.18, to: 1.21 },
    { back: 2, from: 1.05, to: 1.08 },
    // Месяц «только перерасход» истории итога (роль `overspend`, 7 месяцев назад): единственное
    // нарушение — норма Крафтера 2008, решённая «нарушением» (`STORY_OVERSPEND_PLATE`).
    { back: 7, from: 1.2, to: 1.24 },
  ],
};

/** Множитель месячного расхода к норме: из плана перерасхода либо 90–98 %. */
export function monthFactor(plate: string, vehicleId: string, month: string, today: string): number {
  const step = OVER_NORM_PLAN[plate]?.find((s) => s.back === monthsBack(month, today));
  const r = hash01(vehicleId, month, "f");
  return step ? step.from + (step.to - step.from) * r : 0.9 + 0.08 * r;
}

export type PlantedKind = "sunday" | "holiday" | "double" | "night" | "early" | "handover";

/**
 * Живые заправки поверх раскладки: каждая ровно под одно правило аудита, чтобы находка была
 * правдоподобной историей, а не шумом. `back` — желаемый месяц назад; `exact` — только он
 * (последний завершённый и идущий месяцы остаются открытыми; строки истории итога месяца в
 * закрытых месяцах — тоже, см. `plantMonths`), иначе ближайший подходящий из закрытых месяцев (там дата зависит от того, где в календаре выпал праздник или акт). Акты, к
 * которым привязана «заправка у передачи», — те, что есть к этому моменту засева (основа seed.ts:
 * B-DT 2001 91 день назад, B-DT 2002 21 день, P-DT 3002 58 дней — в воскресенье, поэтому та же заправка
 * даёт и A7, и A4); акты частей year/ ложатся позже.
 */
export const PLANTED: ReadonlyArray<{ plate: string; kind: PlantedKind; back: number; exact?: boolean }> = [
  { plate: "B-DT 2005", kind: "double", back: 3, exact: true },
  // Праздничная заправка — фон для старых месяцев (находка «принята»); тянется к самым старым,
  // чтобы не лечь в чистый месяц истории (5 назад). Месяцы с ролями истории ниже ПРИБИТЫ.
  { plate: "B-DT 2009", kind: "holiday", back: 11 },
  { plate: "P-DT 3002", kind: "handover", back: 2 },
  // Один и тот же водитель три закрытых месяца подряд заправляется ночью (A6 → «нарушение»):
  // итог месяца показывает повтор «N-й месяц подряд» 1, 2, 3 (заказ 12.11, OPEN 36, раунд 2).
  // Строки истории ПРИБИТЫ к месяцу (`exact`, раунд 3): демо сбрасывается каждую ночь, и
  // запасной соседний месяц положил бы две ночные заправки в один месяц — повтор бы порвался.
  { plate: "B-DT 2010", kind: "night", back: 4, exact: true },
  { plate: "B-DT 2010", kind: "night", back: 3, exact: true },
  { plate: "B-DT 2010", kind: "night", back: 2, exact: true },
  // Роль `accepted` (6 назад): воскресная заправка — находка A4, принятая без нарушения.
  { plate: "B-DT 2009", kind: "sunday", back: 6, exact: true },
  // Другой водитель, два месяца подряд (роли `otherStreak1`, `otherStreak2`; 10 и 9 назад):
  // серия 1-2 у второго человека, не связанного с повторщиком 1-2-3.
  { plate: "B-DT 2004", kind: "night", back: 10, exact: true },
  { plate: "B-DT 2004", kind: "night", back: 9, exact: true },
  { plate: "B-DT 2001", kind: "early", back: 1, exact: true },
  { plate: "B-DT 2011", kind: "double", back: 0, exact: true },
];

/** Машина перерасхода последнего закрытого месяца: её находка нормы решается «нарушением». */
export const STORY_OVER_NORM_PLATE = "B-DT 2003";
/** Машина месяца «только перерасход» (роль `overspend`): её находка нормы решается «нарушением». */
export const STORY_OVERSPEND_PLATE = "B-DT 2008";

/** Что засев узнал о строках истории итога месяца (раунд 4): где легли и чьи. */
export type StoryPlacement = {
  /** Прибитые строки закрытых месяцев: месяц, куда должна лечь, и лёг ли (`landed`). */
  pinned: ReadonlyArray<{ plate: string; kind: PlantedKind; month: string; landed: boolean; driver: string | null }>;
  /** Водитель машины перерасхода в последнем закрытом месяце (по закреплениям засева). */
  overNormDriver: string | null;
};

/**
 * Предупреждения сброса об истории итога: тишина здесь значила бы, что витрина потеряла повтор
 * или второго человека, а ночной сброс остался зелёным. Сброс от них не падает — строки уходят
 * в `warnings` результата (журнал сброса, `qa:demo`).
 */
export function storyWarnings(p: StoryPlacement): string[] {
  const out: string[] = [];
  for (const r of p.pinned) {
    if (!r.landed) out.push(`demo fuel story: ${r.plate} ${r.kind} not planted in ${r.month} (no fitting day)`);
  }
  // Ночные заправки — по машинам: у каждой своя серия «N-й месяц подряд», и у каждой водитель один.
  const nights = p.pinned.filter((r) => r.kind === "night" && r.landed);
  const byPlate = new Map<string, Set<string | null>>();
  for (const r of nights) byPlate.set(r.plate, (byPlate.get(r.plate) ?? new Set()).add(r.driver));
  for (const [plate, drivers] of byPlate) {
    if (drivers.size > 1) out.push(`demo fuel story: night fills of ${plate} resolve to ${drivers.size} different people — the repeat streak breaks`);
  }
  const repeaters = [...byPlate.values()].map((d) => [...d][0] ?? null);
  // Главный повторщик (1-2-3) — машина с самой поздней ночной заправкой, а не первая по порядку машин.
  const latest = [...nights].sort((a, b) => b.month.localeCompare(a.month))[0];
  const repeater = latest ? latest.driver : null;
  if (repeater && p.overNormDriver === repeater) {
    out.push("demo fuel story: the over-norm driver is the repeat driver — the latest month shows one person, not two");
  }
  if (repeaters.length > 1 && new Set(repeaters).size < repeaters.length) {
    out.push("demo fuel story: the second repeat driver is the same person as the first — the other streak is not a different driver");
  }
  return out;
}

/**
 * Месяцы, в которые засев пробует положить заказную заправку, по порядку. `exact` — ровно месяц
 * `back` (нет подходящего дня — заправки нет, в соседний месяц она не уходит); иначе закрытые
 * месяцы (`back` ≥ 2) от желаемого к соседним, при равенстве — ранний. `months` — месяцы
 * («ГГГГ-ММ»), где у машины есть цель литров.
 */
export function plantMonths(spec: { back: number; exact?: boolean }, months: readonly string[], today: string): string[] {
  const candidates = months.filter((m) => (spec.exact ? monthsBack(m, today) === spec.back : monthsBack(m, today) >= 2));
  return [...candidates].sort((a, b) => Math.abs(monthsBack(a, today) - spec.back) - Math.abs(monthsBack(b, today) - spec.back) || a.localeCompare(b));
}

/** Решение по находке закрытого месяца: статус приложения и короткая заметка. */
export type DemoVerdict = { status: "ok" | "wrong_vehicle" | "violation"; note: string };

/**
 * Что решил бы человек по находке правила `rule`; `n` — порядковый номер находки того же
 * правила (чередует исходы там, где их бывает два). Жёсткая находка (A7) требует заметку.
 */
export function demoVerdict(rule: string, n: number): DemoVerdict {
  switch (rule) {
    case "A4":
      return { status: "ok", note: "Sonntagseinsatz (Sonderfahrt für die Disposition) – freigegeben." };
    case "A5":
      return { status: "ok", note: "Feiertagsfahrt im Sonderauftrag, mit der Disposition abgestimmt." };
    case "A1":
      return { status: "wrong_vehicle", note: "Karte wurde bei einer Vertretung am zweiten Fahrzeug genutzt – Zuordnung korrigiert." };
    case "A7":
      return { status: "ok", note: "Getankt unmittelbar vor der Fahrzeugübergabe, Ablauf mit dem Fahrer geklärt." };
    case "A6":
      return { status: "violation", note: "Tankvorgang nachts nicht durch die Tour erklärbar. Fahrer ermahnt, Karte nur tagsüber." };
    case "A11":
      return { status: "ok", note: "Vergleich mit dem Vorjahr: Ausreißer wegen Baustellenverkehr, Entwicklung wird beobachtet." };
    case "N":
      return n % 2 === 0
        ? { status: "ok", note: "Dauerbaustelle auf der Tour, Mehrverbrauch nachvollziehbar. Weiter beobachten." }
        : { status: "violation", note: "Fahrweise auffällig. Fahrer zum sparsamen Fahren geschult, Verbrauch wird weiter geprüft." };
    default:
      return { status: "ok", note: "Geprüft, in Ordnung." };
  }
}

/** Часть снимка итога, по которой выбираются заметки аудитора. */
type NoteSource = Pick<MonthSummarySnapshot, "month" | "counts" | "outcome"> & {
  data: Pick<MonthSummarySnapshot["data"], "halves">;
  people: readonly Pick<MonthSummarySnapshot["people"][number], "streak" | "kind">[];
};

/** Сколько последних закрытых месяцев получают заметку о нарушениях. */
const NOTED_MONTHS = 3;

/** Заметка к месяцу с нарушениями: число, люди и повтор — то, что показывает итог. */
function violationNote(s: NoteSource): string {
  const n = s.counts.violations;
  const p = s.counts.peopleWithViolations;
  // «Derselbe Fahrer» — о том самом человеке, у которого повтор: блок с самой длинной серией и
  // только если это человек (у блока карты или машины водителя нет).
  const repeater = [...s.people].sort((a, b) => b.streak - a.streak)[0];
  const streak = repeater?.kind === "person" ? repeater.streak : 1;
  const count = `${n} ${n === 1 ? "Verstoß" : "Verstöße"}${p > 1 ? ` bei ${p} Personen` : ""}`;
  if (streak >= 3) return `${count}; derselbe Fahrer ${streak} Monate in Folge – Personalgespräch angesetzt.`;
  if (streak === 2) return `${count}; derselbe Fahrer im zweiten Monat in Folge – schriftlich ermahnt.`;
  return `${count} bestätigt und mit ${p === 1 ? "dem Fahrer" : "den Fahrern"} besprochen.`;
}

/**
 * Короткие заметки аудитора к закрытым месяцам демо (по-немецки — фирма немецкая), из данных
 * самих снимков, а не придуманные. Последние три закрытых месяца с нарушениями говорят о том, что
 * показывает их итог: число нарушений, людей и повтор подряд. Если таких нет — как раньше: месяц
 * с наибольшим числом нарушений (ничья — ранний), последний месяц без нарушений, но с
 * проверенными находками, и последний месяц со сведённым счётом. У месяца не больше одной заметки.
 */
export function demoCloseNotes(summaries: readonly NoteSource[]): Map<string, string> {
  const notes = new Map<string, string>();
  for (const s of summaries.slice(-NOTED_MONTHS)) {
    if (s.counts.violations > 0) notes.set(s.month, violationNote(s));
  }
  if (notes.size > 0) return notes;
  const worst = summaries.reduce<NoteSource | null>(
    (best, s) => (s.counts.violations > 0 && (!best || s.counts.violations > best.counts.violations) ? s : best), null);
  if (worst) notes.set(worst.month, violationNote(worst));
  const calm = [...summaries].reverse().find((s) => s.counts.violations === 0 && s.outcome.ok > 0 && !notes.has(s.month));
  if (calm) {
    const n = calm.outcome.ok;
    notes.set(calm.month, `${n} ${n === 1 ? "Auffälligkeit" : "Auffälligkeiten"} geprüft, in Ordnung – kein Verstoß.`);
  }
  const last = summaries[summaries.length - 1];
  if (last && !notes.has(last.month) && last.data.halves.length > 0 && last.data.halves.every((h) => h.state === "matches")) {
    notes.set(last.month, "Hoyer-Rechnung für beide Monatshälften abgeglichen, keine Differenz.");
  }
  return notes;
}

/**
 * Заметки истории всех месяцев (заказ 12.11): `demoCloseNotes` плюс по ролям месяцев
 * (`demoStoryRoles`): чистый месяц с заметкой «без замечаний», принятая находка, перерасход,
 * второй водитель (повтор) и месяц с принятым расхождением счёта. «Собран позже» заметки не
 * получает — её пишет ручное закрытие. Роль без снимка (итог не собрался) заметки не получает.
 */
export function demoStoryNotes(closed: readonly string[], summaries: readonly (NoteSource & { month: string })[]): Map<string, string> {
  const notes = demoCloseNotes(summaries);
  const bySummary = new Map(summaries.map((x) => [x.month, x]));
  for (const [month, role] of demoStoryRoles(closed)) {
    const snap = bySummary.get(month);
    if (!snap) continue;
    switch (role) {
      case "clean":
        notes.set(month, "Keine Auffälligkeiten – Monat ohne Befund abgeschlossen.");
        break;
      case "accepted":
        notes.set(month, `${snap.outcome.ok} ${snap.outcome.ok === 1 ? "Auffälligkeit" : "Auffälligkeiten"} geprüft, in Ordnung – kein Verstoß.`);
        break;
      case "overspend":
        notes.set(month, "Mehrverbrauch über der Norm bestätigt – Fahrer zum sparsamen Fahren geschult.");
        break;
      case "otherStreak2":
        notes.set(month, violationNote(snap));
        break;
      case "otherStreak1":
        notes.set(month, "Hoyer-Rechnung 1. Hälfte: Differenz von 2,10 € (Servicegebühr) mit der Buchhaltung geklärt, Abweichung akzeptiert.");
        break;
      default:
        break;
    }
  }
  return notes;
}

/** Станции — ровно как их заведёт импорт выписки (`splitStation`: адрес, PLZ, город, «(AP)» = партнёр). */
export type DemoStation = {
  name_raw: string;
  short_name: string;
  address: string;
  postal_code: string;
  city: string;
  is_partner: boolean;
  /** Доля заправок на станции. */
  weight: number;
};
export const COMPANY_STATIONS: DemoStation[] = [
  { name_raw: "Hoyer Automatenstation - Am Juliusturm 40, 13599 Berlin", short_name: "Juliusturm", address: "Am Juliusturm 40", postal_code: "13599", city: "Berlin", is_partner: false, weight: 0.45 },
  { name_raw: "Hoyer Automatenstation - Nonnendammallee 101, 13629 Berlin", short_name: "Siemensstadt", address: "Nonnendammallee 101", postal_code: "13629", city: "Berlin", is_partner: false, weight: 0.3 },
  { name_raw: "Hoyer Automatenstation - Heerstraße 400, 14055 Berlin", short_name: "Heerstraße", address: "Heerstraße 400", postal_code: "14055", city: "Berlin", is_partner: false, weight: 0.15 },
  { name_raw: "Sprint Tankstelle (AP) - Falkenseer Chaussee 200, 13583 Berlin", short_name: "Sprint Falkensee", address: "Falkenseer Chaussee 200", postal_code: "13583", city: "Berlin", is_partner: true, weight: 0.1 },
];
export const DEPOT_STATIONS: DemoStation[] = [
  { name_raw: "Hoyer Automatenstation - Großbeerenstraße 231, 14480 Potsdam", short_name: "Potsdam Süd", address: "Großbeerenstraße 231", postal_code: "14480", city: "Potsdam", is_partner: false, weight: 0.5 },
  { name_raw: "Hoyer Automatenstation - Michendorfer Chaussee 30, 14473 Potsdam", short_name: "Michendorfer Ch.", address: "Michendorfer Chaussee 30", postal_code: "14473", city: "Potsdam", is_partner: false, weight: 0.3 },
  { name_raw: "Hoyer Automatenstation - Am Golfplatz 1, 14979 Großbeeren", short_name: "Großbeeren", address: "Am Golfplatz 1", postal_code: "14979", city: "Großbeeren", is_partner: false, weight: 0.12 },
  { name_raw: "Sprint Tankstelle (AP) - Potsdamer Straße 50, 14513 Teltow", short_name: "Sprint Teltow", address: "Potsdamer Straße 50", postal_code: "14513", city: "Teltow", is_partner: true, weight: 0.08 },
];

/** Станция по числу 0…1 и весам. */
export function pickStation<T extends { weight: number }>(stations: readonly T[], x: number): T {
  let acc = 0;
  for (const s of stations) {
    acc += s.weight;
    if (x < acc) return s;
  }
  return stations[stations.length - 1];
}

const pad2 = (n: number) => String(n).padStart(2, "0");
/** Последний день месяца даты `iso`. */
export const lastDayOfMonth = (iso: string) =>
  `${iso.slice(0, 7)}-${pad2(new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate())}`;
/** ISO-день недели: 1 — понедельник … 7 — воскресенье. */
const isoWeekday = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};
const cents = (n: number) => Math.round(n * 100);

/**
 * Пробег за каждый полный месяц последнего года по месячным точкам журнала одометра: точка
 * на последний день месяца в 15:00 UTC (так их кладёт seed.ts). Месяц без точки на оба
 * конца (машина в парке меньше) не попадает в список.
 */
export function monthlyKm(
  points: ReadonlyArray<{ odometer: number; recorded_at: string }>,
  tz: string,
  today: string,
): Array<{ month: string; km: number }> {
  const endOdometer = new Map<string, number>();
  for (const p of points) {
    const at = new Date(p.recorded_at);
    if (Number.isNaN(at.getTime()) || at.toISOString().slice(11, 19) !== "15:00:00") continue;
    const day = dateIn(p.recorded_at, tz);
    if (day !== lastDayOfMonth(day)) continue;
    endOdometer.set(day.slice(0, 7), p.odometer);
  }
  const current = today.slice(0, 7);
  const oldest = addMonths(current, -12);
  const out: Array<{ month: string; km: number }> = [];
  for (const [month, odometer] of endOdometer) {
    const before = endOdometer.get(addMonths(month, -1));
    if (before == null || month >= current || month < oldest || odometer <= before) continue;
    out.push({ month, km: odometer - before });
  }
  return out.sort((a, b) => a.month.localeCompare(b.month));
}

// ── Засев ────────────────────────────────────────────────────────────────────

export interface SeedDemoFuelOptions {
  companyId: string;
  depotId: string;
  ownerUserId: string;
  now: Date;
  timezone: string;
}

/** Что засеяно — для отчёта qa:demo. */
export interface SeedDemoFuelSummary {
  stations: number;
  prices: number;
  statements: number;
  transactions: number;
  invoices: number;
  dayMarks: number;
  /** Заправок без привязки к машине — должно быть 0 (аудит «готов»). */
  unresolved: number;
  /** Строк, которые контрольный пересчёт привязки и цены переписал, — должно быть 0. */
  recomputeChanged: number;
  /** Находки аудита: всего живых, открытых (2–4, только в последнем завершённом и идущем месяце) и решённых. */
  findings: number;
  openFindings: number;
  resolvedFindings: number;
  findingRules: string[];
  /** Месяц начала аудита и закрытые месяцы (журнал месяцев) — демо: прошлое закрыто, последний завершённый ждёт счёт. */
  auditStart: string | null;
  closedMonths: string[];
  /** Закрытых месяцев с замороженным итогом месяца — должно совпасть с `closedMonths`. */
  summarizedMonths: number;
  /** Предупреждения об истории итога месяца (`storyWarnings`): сброс идёт дальше, строки — в журнал. */
  warnings: string[];
}

type Vehicle = {
  id: string;
  organization_id: string;
  plate_number: string;
  fuel_type: string;
  status: string;
  avg_fuel_consumption: number | string | null;
  assigned_employee_id: string | null;
};
type OdoPoint = { vehicle_id: string; odometer: number; recorded_at: string };
type Assignment = { vehicle_id: string; employee_id: string; assigned_at: string; released_at: string | null };
type Tx = Row & {
  occurred_local: string;
  liters: number;
  net_amount: number;
  _month: string;
};

export async function seedDemoFuel(admin: Admin, opts: SeedDemoFuelOptions): Promise<SeedDemoFuelSummary> {
  const { companyId, depotId, ownerUserId, now, timezone: tz } = opts;
  // Локации компании — для того, что в них живёт (машины, одометр, закрепления, отсутствия).
  // Данные топлива пишутся только под `companyId` — голову (230).
  const orgIds = [companyId, depotId];
  const today = todayIn(tz, now);
  const yesterday = addDaysIso(today, -1);
  const nowIso = now.toISOString();
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
  const local = (day: string, hhmm: string) => localToUtcIso(`${day}T${hhmm}`, tz);

  // ── Что уже засеяно: машины, журнал одометра, месячные литры, закрепления, акты, отсутствия ──
  const [orgs, vehicles, points, assignments, acts, leaves, sick, repairs] = await Promise.all([
    must(admin.from("organizations").select("id, federal_state").in("id", orgIds), "orgs"),
    must(
      admin.from("vehicles")
        .select("id, organization_id, plate_number, fuel_type, status, avg_fuel_consumption, assigned_employee_id")
        .in("organization_id", orgIds).order("plate_number").limit(200),
      "vehicles",
    ),
    readAll<OdoPoint>((from, to) =>
      admin.from("vehicle_odometer_entries").select("vehicle_id, odometer, recorded_at")
        .in("organization_id", orgIds).is("voided_at", null).order("recorded_at").order("id").range(from, to)),
    must(
      admin.from("vehicle_assignments").select("vehicle_id, employee_id, assigned_at, released_at")
        .in("organization_id", orgIds).order("assigned_at").limit(1000),
      "assignments",
    ),
    readAll<{ vehicle_id: string; submitted_at: string | null }>((from, to) =>
      admin.from("vehicle_handovers").select("vehicle_id, submitted_at")
        .in("organization_id", orgIds).order("id").range(from, to)),
    readAll<{ employee_id: string; starts_on: string; ends_on: string }>((from, to) =>
      admin.from("leaves").select("employee_id, starts_on, ends_on")
        .in("organization_id", orgIds).order("id").range(from, to)),
    readAll<{ employee_id: string; starts_on: string; ends_on: string }>((from, to) =>
      admin.from("sick_leaves").select("employee_id, starts_on, ends_on")
        .in("organization_id", orgIds).order("id").range(from, to)),
    readAll<{ vehicle_id: string; occurred_on: string }>((from, to) =>
      admin.from("repairs").select("vehicle_id, occurred_on")
        .in("organization_id", orgIds).eq("status", "in_progress").order("id").range(from, to)),
  ]);
  for (const r of [points, acts, leaves, sick, repairs]) {
    if (r.error) throw new SeedFuelError(`fuel seed read: ${r.error.message}`);
  }

  const vehicleList = vehicles as Vehicle[];
  const diesel = vehicleList.filter((v) => v.fuel_type === "diesel" && Number(v.avg_fuel_consumption) > 0);
  // Нечего заправлять — нечего и сеять (так же засев без машин в тестах на фейковой базе).
  if (diesel.length === 0) {
    return { stations: 0, prices: 0, statements: 0, transactions: 0, invoices: 0, dayMarks: 0, unresolved: 0, recomputeChanged: 0, findings: 0, openFindings: 0, resolvedFindings: 0, findingRules: [], auditStart: null, closedMonths: [], summarizedMonths: 0, warnings: [] };
  }
  const pointsBy = new Map<string, OdoPoint[]>();
  for (const p of points.data) pointsBy.set(p.vehicle_id, [...(pointsBy.get(p.vehicle_id) ?? []), { ...p, odometer: Number(p.odometer) }]);
  const absent = new Map<string, Set<string>>();
  for (const l of [...leaves.data, ...sick.data]) {
    const set = absent.get(l.employee_id) ?? new Set<string>();
    for (let d = l.starts_on; d <= l.ends_on; d = addDaysIso(d, 1)) set.add(d);
    absent.set(l.employee_id, set);
  }
  const actDays = new Set(acts.data.filter((a) => a.submitted_at).map((a) => `${a.vehicle_id}|${dateIn(a.submitted_at as string, tz)}`));
  const holidays = new Map<string, Set<string>>();
  const firstYear = Number(today.slice(0, 4)) - 2;
  for (const o of orgs as { id: string; federal_state: string | null }[]) {
    holidays.set(o.id, new Set(holidaysBetween(firstYear, firstYear + 3, o.federal_state as FederalState | null).keys()));
  }
  /** Кто вёл машину в момент `at` — по журналу закреплений (как резолвер). */
  const driverAt = (vehicleId: string, at: string) => {
    const t = Date.parse(at);
    return (assignments as Assignment[]).find(
      (a) => a.vehicle_id === vehicleId && Date.parse(a.assigned_at) <= t && (a.released_at === null || t < Date.parse(a.released_at)),
    )?.employee_id ?? null;
  };

  // ── Машина в ремонте: событие статуса в момент начала ремонта ──
  // Без истории статусов правило «заправка, когда машина не на ходу» берёт ТЕКУЩИЙ статус
  // как статус всей жизни машины — и каждая заправка Ducato за год стала бы жёсткой находкой.
  // Событие говорит правду: на ходу до ремонта, в мастерской с его первого дня.
  const offRoadFrom = new Map<string, string>();
  const statusRows: Row[] = [];
  for (const v of vehicleList.filter((x) => x.status === "in_maintenance")) {
    const since = repairs.data.filter((r) => r.vehicle_id === v.id).map((r) => r.occurred_on).sort()[0] ?? addDaysIso(today, -2);
    offRoadFrom.set(v.id, since);
    statusRows.push({
      organization_id: v.organization_id,
      vehicle_id: v.id,
      previous_status: "active",
      new_status: "in_maintenance",
      event_type: "manual",
      actor_id: ownerUserId,
      comment: "Werkstatt: Kupplung prüfen",
      created_at: local(since, "07:30"),
    });
  }
  await insert(admin, "vehicle_status_events", statusRows, "status events");

  // ── «Использование машин» (217): шесть ручных отметок за последние недели ──
  // Ducato дважды в мастерской без смены статуса (W), подменная машина в резерве (S),
  // машина Potsdam в работе там, где плана нет (E). Журнал append-only — только вставка.
  const workdays: string[] = [];
  for (let d = yesterday; workdays.length < 30; d = addDaysIso(d, -1)) {
    if (isoWeekday(d) <= 5 && !holidays.get(companyId)?.has(d)) workdays.push(d);
  }
  const ducato = vehicleList.find((v) => v.organization_id === companyId && v.status === "in_maintenance");
  const spare = vehicleList.find((v) => v.organization_id === companyId && !v.assigned_employee_id);
  const depotVan = vehicleList.find((v) => v.organization_id === depotId);
  const markPlan: Array<{ v: Vehicle | undefined; code: "E" | "W" | "S"; days: string[] }> = [
    { v: ducato, code: "W", days: [workdays[11], workdays[12]] },
    { v: spare, code: "S", days: [workdays[1], workdays[2]] },
    { v: depotVan, code: "E", days: [workdays[4], workdays[16]] },
  ];
  const markRows: Row[] = markPlan.flatMap((m) =>
    m.v ? m.days.map((day) => ({ organization_id: (m.v as Vehicle).organization_id, vehicle_id: (m.v as Vehicle).id, day, code: m.code, created_by: ownerUserId })) : [],
  );
  await insert(admin, "vehicle_day_marks", markRows, "day marks");
  const workshopDays = new Set(markPlan.filter((m) => m.code === "W" && m.v).flatMap((m) => m.days.map((d) => `${(m.v as Vehicle).id}|${d}`)));

  // ── Станции: справочник фирмы (голова). Машины головы заправляются у берлинских,
  // машины Potsdam — у бранденбургских: разброс по месту, а не по хранению.
  const stationsBy = new Map<string, Array<DemoStation & { id: string }>>([
    [companyId, COMPANY_STATIONS.map((s) => ({ ...s, id: randomUUID() }))],
    [depotId, DEPOT_STATIONS.map((s) => ({ ...s, id: randomUUID() }))],
  ]);
  await insert(
    admin,
    "fuel_stations",
    orgIds.flatMap((loc) =>
      (stationsBy.get(loc) ?? []).map((s) => ({
        id: s.id,
        organization_id: companyId,
        provider: PROVIDER,
        name_raw: s.name_raw,
        short_name: s.short_name,
        address: s.address,
        postal_code: s.postal_code,
        city: s.city,
        is_partner: s.is_partner,
      })),
    ),
    "fuel stations",
  );

  // ── Договорные цены по половинам счёта: от первой заправки до текущей половины ──
  const firstMonth = diesel
    .flatMap((v) => monthlyKm(pointsBy.get(v.id) ?? [], tz, today).map((m) => `${m.month}-01`))
    .sort()[0] ?? `${today.slice(0, 7)}-01`;
  const halves = halvesCovering(firstMonth, today);
  // Одно исключение по станции: партнёрская станция фирмы дороже базы в одной половине.
  // Договорная цена одна на фирму (решение владельца 3, 06.10) — одна база на половину.
  const exceptionHalf = halves[Math.max(0, halves.length - 5)];
  const partner = (stationsBy.get(companyId) ?? []).find((s) => s.is_partner);
  const priceRows: Row[] = halves.map((h, k) => ({
    organization_id: companyId,
    provider: PROVIDER,
    product: "diesel",
    valid_from: h.from,
    valid_to: h.to,
    station_id: null as string | null,
    net_price: contractNetPrice(k),
    note: "",
    created_by: ownerUserId,
  }));
  if (partner && exceptionHalf) {
    priceRows.push({
      organization_id: companyId,
      provider: PROVIDER,
      product: "diesel",
      valid_from: exceptionHalf.from,
      valid_to: exceptionHalf.to,
      station_id: partner.id,
      net_price: Math.round((contractNetPrice(halves.length - 5) + 0.035) * 10_000) / 10_000,
      note: "Akzeptanzpartner: Sonderkondition laut Hoyer-Schreiben",
      created_by: ownerUserId,
    });
  }
  await insert(admin, "fuel_prices", priceRows, "fuel prices");

  // ── Контекст привязки — тот же, что у импорта выписки: карты, передачи и закрепления всей
  // компании, цены — из головы. Один на фирму, как и сам пересчёт (230).
  const client = admin as unknown as RecomputeClient;
  const ctx: ResolveContext = await loadResolveContext(companyId, tz, client);
  const cards = ctx.cards.filter((c) => c.status !== "archived");

  // ── Заправки: месячные литры раскладываются по будним дням месяца ──
  const txs: Tx[] = [];
  type Cand = { day: string; local: string; at: string; station: string; card: string; driver: string; resolved: Resolved };
  /** Карта, которая на этот момент привязывается к машине и её водителю (как у импорта); нет такой — null. */
  const probeAt = (v: Vehicle, day: string, hhmm: string, station: string): Cand | null => {
    const at = local(day, hhmm);
    const driver = driverAt(v.id, at);
    if (!driver) return null;
    for (const c of cards) {
      const resolved = resolveTransaction(
        { provider: PROVIDER, card_number_raw: c.card_number, occurred_at: at, occurred_local: `${day}T${hhmm}`, product: "diesel", station_id: station, liters: 50, vehicle_override_id: null },
        ctx,
      );
      if (resolved.resolution === "resolved" && resolved.vehicle_id === v.id && resolved.employee_id === driver) {
        return { day, local: `${day}T${hhmm}`, at, station, card: c.card_number, driver, resolved };
      }
    }
    return null;
  };
  /** Строка заправки: привязка и цена — тем же резолвером, что у импорта. */
  const buildTx = (v: Vehicle, c: Cand, l: number): Tx => {
    const fresh = resolveTransaction(
      { provider: PROVIDER, card_number_raw: c.card, occurred_at: c.at, occurred_local: c.local, product: "diesel", station_id: c.station, liters: l, vehicle_override_id: null },
      ctx,
    );
    if (fresh.net_price === null || fresh.net_amount === null) throw new SeedFuelError(`fuel: no contract price for ${c.local}`);
    // Цена на колонке (брутто) — договорная плюс наценка колонки и НДС 19 %.
    const pump = Math.round((fresh.net_price + 0.055 + 0.03 * hash01(c.local, "p")) * 1.19 * 1_000) / 1_000;
    return {
      organization_id: companyId,
      statement_id: "",
      provider: PROVIDER,
      card_number_raw: c.card,
      card_label_raw: v.plate_number,
      occurred_local: c.local,
      occurred_at: c.at,
      liters: l,
      product: "diesel",
      product_raw: "Diesel",
      pump_amount_gross: Math.round(l * pump * 100) / 100,
      station_id: c.station,
      card_id: fresh.card_id,
      employee_id: fresh.employee_id,
      vehicle_id: fresh.vehicle_id,
      resolution: fresh.resolution,
      resolved_at: nowIso,
      price_id: fresh.price_id,
      net_price: fresh.net_price,
      net_amount: fresh.net_amount,
      doc_statement_id: null as string | null,
      doc_net_price: null as number | null,
      doc_net_amount: null as number | null,
      doc_gross_amount: null as number | null,
      doc_vat_rate: null as number | null,
      _month: c.local.slice(0, 7),
    };
  };
  /** Машина в этот день заведомо не заправляется «как обычно»: акт, мастерская, ремонт. */
  const blockedDay = (v: Vehicle, day: string) =>
    actDays.has(`${v.id}|${day}`) || workshopDays.has(`${v.id}|${day}`) || ((offRoadFrom.get(v.id) ?? "9999") <= day);

  const storyPinned: Array<StoryPlacement["pinned"][number] & { landed: boolean; driver: string | null }> = [];
  diesel.forEach((v, vi) => {
    // Локация машины: праздники её земли (A5 считает по локации машины) и её станции.
    const org = v.organization_id;
    const stations = stationsBy.get(org) ?? [];
    const norm = Number(v.avg_fuel_consumption);
    const targets: Array<{ from: string; to: string; cents: number; closed: boolean }> = [];
    for (const m of monthlyKm(pointsBy.get(v.id) ?? [], tz, today)) {
      const first = `${m.month}-01`;
      // 90–98 % нормы, а у машин из OVER_NORM_PLAN — выше нормы (см. шапку, решение 10.11).
      targets.push({ from: first, to: lastDayOfMonth(first), cents: Math.round(m.km * norm * monthFactor(v.plate_number, v.id, m.month, today)), closed: true });
    }
    // Текущий месяц: по пробегу от точки конца прошлого месяца до сегодняшней, 90–96 % нормы.
    const monthStart = `${today.slice(0, 7)}-01`;
    const pts = pointsBy.get(v.id) ?? [];
    const base = [...pts].reverse().find((p) => dateIn(p.recorded_at, tz) < monthStart);
    const last = pts[pts.length - 1];
    if (base && last && last !== base && yesterday >= monthStart) {
      const km = last.odometer - base.odometer;
      const planned = OVER_NORM_PLAN[v.plate_number]?.some((s) => s.back === 0);
      const factor = planned ? monthFactor(v.plate_number, v.id, today.slice(0, 7), today) : 0.9 + (vi % 5) * 0.015;
      targets.push({ from: monthStart, to: yesterday, cents: Math.round(km * norm * factor), closed: false });
    }

    // ── Заказные находки аудита (PLANTED): одна-две «живые» заправки поверх месячной раскладки.
    // Их литры вычитаются из литров месяца, чтобы расход месяца остался заданным. Если для
    // записи нет подходящего дня (отпуск, акт, праздник, нет акта у машины) — запись пропускается.
    const extras = new Map<string, Array<{ cand: Cand; liters: number }>>(); // месяц → заправки
    const reserved = new Set<string>(); // дни, которые обычная раскладка не трогает
    for (const spec of PLANTED.filter((p) => p.plate === v.plate_number)) {
      // Месяцы по `plantMonths`: прибитая строка — только свой месяц, прочие — от желаемого к соседям.
      const eligible = targets.filter((t) => spec.exact || t.closed);
      const order = plantMonths(spec, eligible.map((t) => t.from.slice(0, 7)), today)
        .map((m) => eligible.find((t) => t.from.slice(0, 7) === m) as (typeof targets)[number]);
      // Прибитая строка закрытого месяца — строка истории итога: где должна лечь — записываем.
      const pinned = spec.exact && spec.back >= 2
        ? { plate: spec.plate, kind: spec.kind, month: addMonths(today.slice(0, 7), -spec.back), landed: false, driver: null as string | null }
        : null;
      if (pinned) storyPinned.push(pinned);
      for (const tgt of order) {
        const days: string[] = [];
        for (let d = tgt.from; d <= tgt.to; d = addDaysIso(d, 1)) days.push(d);
        const start = Math.floor(hash01(v.id, spec.kind, tgt.from) * days.length);
        const rotated = [...days.slice(start), ...days.slice(0, start)];
        let found: Array<{ cand: Cand; liters: number }> | null = null;
        if (spec.kind === "handover") {
          // Заправка через 40 минут после подписи акта передачи: правило «заправка у передачи».
          for (const a of acts.data.filter((x) => x.vehicle_id === v.id && x.submitted_at)) {
            const actLocal = dateIn(a.submitted_at as string, tz);
            if (actLocal < tgt.from || actLocal > tgt.to || reserved.has(actLocal)) continue;
            const at = new Date(Date.parse(a.submitted_at as string) + 40 * 60_000).toISOString();
            const hhmm = new Intl.DateTimeFormat("sv-SE", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at));
            const cand = dateIn(at, tz) === actLocal ? probeAt(v, actLocal, hhmm, pickStation(stations, hash01(v.id, actLocal, "s")).id) : null;
            if (cand && !absent.get(cand.driver)?.has(actLocal) && !workshopDays.has(`${v.id}|${actLocal}`)) {
              found = [{ cand, liters: 38 }];
              break;
            }
          }
        } else {
          for (const day of rotated) {
            if (reserved.has(day) || day > yesterday) continue;
            // Ночная заправка в последний день месяца легла бы уже за месячную точку одометра.
            if (spec.kind === "night" && day === tgt.to) continue;
            const wd = isoWeekday(day);
            const isHoliday = Boolean(holidays.get(org)?.has(day));
            if (spec.kind === "sunday" && wd !== 7) continue;
            if (spec.kind === "holiday" && !(isHoliday && wd <= 6)) continue;
            if (!["sunday", "holiday"].includes(spec.kind) && (wd > 5 || isHoliday)) continue;
            if (blockedDay(v, day)) continue;
            const station = pickStation(stations, hash01(v.id, day, "s")).id;
            const times = spec.kind === "double" ? ["07:05", "10:50"] : [{ sunday: "09:20", holiday: "10:15", night: "21:40", early: "04:25" }[spec.kind as string] as string];
            const cands = times.map((t) => probeAt(v, day, t, station));
            if (cands.some((c) => !c || absent.get(c.driver)?.has(day))) continue;
            // Две заправки подряд — одна и та же карта (иначе правило «подряд» их не свяжет).
            if (new Set(cands.map((c) => (c as Cand).card)).size !== 1) continue;
            const litersOf = spec.kind === "double" ? [28, 21] : [spec.kind === "night" || spec.kind === "early" ? 46 : 42];
            found = cands.map((c, i) => ({ cand: c as Cand, liters: litersOf[i] }));
            break;
          }
        }
        const need = found ? found.reduce((s, e) => s + e.liters * 100, 0) : 0;
        if (!found || tgt.cents - need < LITERS_MIN) continue;
        if (pinned) {
          pinned.landed = true;
          pinned.driver = found[0].cand.driver;
        }
        for (const e of found) reserved.add(e.cand.day);
        tgt.cents -= need;
        extras.set(tgt.from, [...(extras.get(tgt.from) ?? []), ...found]);
        break;
      }
    }

    for (const tgt of targets) {
      // Кандидаты: будни месяца, где карта водителя на момент привязывается именно к этой машине.
      const candidates: Cand[] = [];
      for (let day = tgt.from; day <= tgt.to; day = addDaysIso(day, 1)) {
        if (isoWeekday(day) > 5 || holidays.get(org)?.has(day) || reserved.has(day)) continue;
        if (blockedDay(v, day)) continue;
        const hhmm = `${pad2(HOUR_FROM + Math.floor(hash01(v.id, day, "h") * HOURS))}:${pad2(Math.floor(hash01(v.id, day, "m") * 60))}`;
        const station = pickStation(stations, hash01(v.id, day, "s")).id;
        const cand = probeAt(v, day, hhmm, station);
        if (!cand || absent.get(cand.driver)?.has(day)) continue;
        candidates.push(cand);
      }
      const n = refuelCount(tgt.cents, candidates.length);
      if (n === null) {
        // Текущий месяц в первые дни — законно без заправок; закрытый месяц обязан сойтись.
        if (!tgt.closed) continue;
        throw new SeedFuelError(`fuel: ${v.plate_number} ${tgt.from}: ${tgt.cents / 100} l on ${candidates.length} days`);
      }
      const liters = splitLiters(tgt.cents, n, (j) => hash01(v.id, tgt.from, j) * 2 - 1);
      pickEvenly(candidates, n).forEach((c, j) => txs.push(buildTx(v, c, liters[j] / 100)));
      for (const e of extras.get(tgt.from) ?? []) txs.push(buildTx(v, e.cand, e.liters));
    }
  });

  // ── Выписки: Umsatzliste фирмы за каждый месяц (Hoyer присылает одну на фирму, без
  // разбивки по депо), загружена через пару дней после конца месяца ──
  const statementRows: Row[] = [];
  const statementOf = new Map<string, { id: string; uploadedAt: string }>();
  const sha = (...parts: string[]) => createHash("sha256").update(`kepwise-demo:${parts.join(":")}`).digest("hex");
  {
    const months = [...new Set(txs.map((t) => t._month))].sort();
    for (const month of months) {
      const rows = txs.filter((t) => t._month === month);
      const days = rows.map((t) => t.occurred_local.slice(0, 10)).sort();
      const id = randomUUID();
      const planned = local(addDaysIso(lastDayOfMonth(`${month}-01`), 2), "08:30");
      const uploadedAt = planned < ago(3) ? planned : ago(3);
      statementOf.set(month, { id, uploadedAt });
      rows.forEach((t) => (t.statement_id = id));
      statementRows.push({
        id,
        organization_id: companyId,
        provider: PROVIDER,
        file_name: `Hoyer_Umsatzliste_${month}.xlsx`,
        file_sha256: sha(companyId, month),
        archive_path: null,
        period_from: days[0],
        period_to: days[days.length - 1],
        rows_total: rows.length,
        rows_new: rows.length,
        rows_known: 0,
        uploaded_by: ownerUserId,
        uploaded_at: uploadedAt,
        source_kind: "umsatzliste_xlsx",
        invoice_no: "",
        invoice_date: null as string | null,
        doc_period_from: null as string | null,
        doc_period_to: null as string | null,
      });
    }
  }

  // ── Счета Hoyer (PDF) за все завершённые половины, кроме первой половины последнего
  // завершённого месяца: подтверждают строки выписки ──
  // Деньги документа = договорная цена строки (НДС 19 %), сбор 0: итог периода сходится с
  // заправками ровно в 0,00 € — так выглядит период, который бухгалтер уже закрыл. Счёт один
  // на фирму за половину (230): Hoyer выставляет его фирме, без разбивки по депо.
  // Без счёта остаётся ровно одна половина — первая у последнего завершённого месяца: он «Ждёт
  // счёт» (шаги 2–4 при этом чистые — ничего красного), а все месяцы до него со счетами по
  // обеим половинам закрываются в журнале месяцев ниже.
  const storyDiffMonth = addMonths(today.slice(0, 7), -storyRoleBack("otherStreak1"));
  const lastHalf = lastClosedHalf(today);
  const waitingHalfFrom = `${lastFinishedMonth(today)}-01`;
  const invoiceRows: Row[] = [];
  const partRows: Row[] = [];
  const firstTxDay = txs.map((t) => t.occurred_local.slice(0, 10)).sort()[0];
  for (const half of firstTxDay ? halvesCovering(firstTxDay, lastHalf.to) : []) {
    if (half.from === waitingHalfFrom) continue;
    const rows = txs.filter((t) => t.occurred_local.slice(0, 10) >= half.from && t.occurred_local.slice(0, 10) <= half.to);
    if (rows.length === 0) continue;
    const id = randomUUID();
    const halfNo = (Number(half.from.slice(5, 7)) - 1) * 2 + (half.from.endsWith("-01") ? 1 : 2);
    const invoiceNo = `D${half.to.slice(0, 4)}-${String(4_400 + halfNo * 2).padStart(5, "0")}`;
    const invoiceDate = addDaysIso(half.to, 3) < today ? addDaysIso(half.to, 3) : today;
    const stmt = statementOf.get(half.from.slice(0, 7));
    const after = stmt ? new Date(Date.parse(stmt.uploadedAt) + 3_600_000).toISOString() : ago(2);
    const onDate = local(invoiceDate, "09:15");
    const wanted = onDate > after ? onDate : after;
    const uploadedAt = wanted < ago(1) ? wanted : ago(1);
    let net = 0;
    let gross = 0;
    let liters = 0;
    for (const t of rows) {
      const g = Math.round(t.net_amount * 119) / 100;
      t.doc_statement_id = id;
      t.doc_net_price = t.net_price;
      t.doc_net_amount = t.net_amount;
      t.doc_gross_amount = g;
      t.doc_vat_rate = 19;
      net += cents(t.net_amount);
      gross += cents(g);
      liters += cents(t.liters);
    }
    statementRows.push({
      id,
      organization_id: companyId,
      provider: PROVIDER,
      file_name: `Hoyer_Rechnung_${invoiceNo}.pdf`,
      file_sha256: sha(companyId, "invoice", invoiceNo),
      archive_path: null,
      period_from: half.from,
      period_to: half.to,
      rows_total: rows.length,
      rows_new: 0,
      rows_known: rows.length,
      uploaded_by: ownerUserId,
      uploaded_at: uploadedAt,
      source_kind: "invoice_pdf",
      invoice_no: invoiceNo,
      invoice_date: invoiceDate,
      doc_period_from: half.from,
      doc_period_to: half.to,
    });
    const invoiceId = randomUUID();
    // Роль `otherStreak1`: счёт первой половины больше наших строк на 2,10 € — расхождение, которое
    // `closeDemoMonths` принимает событием `half_accepted` (снимок −2,10 совпадает со счётом до цента).
    const diffCents = half.from === `${storyDiffMonth}-01` ? -Math.round(ACCEPTED_HALF_DIFF * 100) : 0;
    const totals = {
      net_total: (net + diffCents) / 100,
      gross_total: (gross + Math.round(diffCents * 1.19)) / 100,
      fee_total: 0,
      liters_by_product: { diesel: liters / 100 },
    };
    invoiceRows.push({
      id: invoiceId,
      organization_id: companyId,
      provider: PROVIDER,
      period_from: half.from,
      period_to: half.to,
      invoice_no: invoiceNo,
      note: "",
      created_by: ownerUserId,
      statement_id: id,
      source: "invoice_pdf",
      ...totals,
    });
    // Слагаемое периода (176) — то, что пишет `apply_fuel_invoice_totals`; итог = сумма слагаемых.
    partRows.push({ organization_id: companyId, invoice_id: invoiceId, statement_id: id, invoice_no: invoiceNo, ...totals });
  }

  await insert(admin, "fuel_statements", statementRows, "fuel statements");
  await insert(
    admin,
    "fuel_transactions",
    txs.map(({ _month, ...row }) => {
      void _month;
      return row;
    }),
    "fuel transactions",
  );
  await insert(admin, "fuel_invoices", invoiceRows, "fuel invoices");
  await insert(admin, "fuel_invoice_parts", partRows, "fuel invoice parts");

  // ── Контроль: пересчёт привязки и цены приложения не должен найти, что менять. Один
  // проход по голове — это вся компания (230). ──
  const { updated: recomputeChanged, failed: recomputeFailed } = await recomputeTransactions(companyId, tz, { client });
  if (recomputeFailed > 0) throw new SeedFuelError(`fuel recompute failed rows: ${recomputeFailed}`);
  // ── Находки аудита — тем же пересчётом, что после загрузки выписки, по всей истории;
  // один на компанию: правила периода считают машины всех локаций (230). ──
  const { failed: findingsFailed } = await recomputeFindings(companyId, tz);
  if (findingsFailed > 0) throw new SeedFuelError(`fuel findings failed rows: ${findingsFailed}`);
  // ── Решения по находкам: закрытые месяцы решены, в последнем завершённом и идущем — 2–4 открытые ──
  const found = await must(
    admin.from("fuel_audit_findings")
      .select("id, rule, severity, period_from, vehicle_id, details, status, resolved_gone")
      .eq("organization_id", companyId).eq("resolved_gone", false).order("period_from").order("dedupe_key").limit(1000),
    "findings",
  ) as Array<{ id: string; rule: string; severity: string; period_from: string | null; vehicle_id: string | null; details: Record<string, unknown>; status: string; resolved_gone: boolean }>;
  const keepFrom = lastFinishedMonth(today);
  const verdictCount = new Map<string, number>();
  const latestClosed = addMonths(keepFrom, -1);
  // Месяцы с нарушением «перерасход» по истории: последний закрытый (машина `STORY_OVER_NORM_PLATE`)
  // и месяц роли `overspend` (машина `STORY_OVERSPEND_PLATE`); в каждом «нарушением» решается одна находка.
  const idOfPlate = (plate: string) => vehicleList.find((v) => v.plate_number === plate)?.id ?? null;
  const overNormVehicleId = idOfPlate(STORY_OVER_NORM_PLATE);
  const storyOverNorm = new Map<string, string | null>([
    [latestClosed, overNormVehicleId],
    [addMonths(today.slice(0, 7), -storyRoleBack("overspend")), idOfPlate(STORY_OVERSPEND_PLATE)],
  ]);
  const overNormDecided = new Set<string>();
  // Из открытых месяцев остаётся открытой одна периодная находка с наибольшим расходом к норме
  // (история «перерасход разбирают сейчас»); остальные периодные решены, событийные (заправка
  // ночью, две подряд) — открыты: их как раз и должен разобрать человек.
  const ratioOf = (f: { details: Record<string, unknown> }) => Number(f.details.consumption) / Number(f.details.norm) || 0;
  const periodic = found.filter((f) => f.period_from && f.period_from.slice(0, 7) >= keepFrom && ["N", "A11", "K", "P"].includes(f.rule));
  const keepPeriodic = periodic.sort((a, b) => ratioOf(b) - ratioOf(a))[0]?.id;
  for (const f of found) {
    if (f.severity === "info" || !f.period_from || f.status !== "open") continue;
    const month = f.period_from.slice(0, 7);
    if (month >= keepFrom && (f.id === keepPeriodic || !["N", "A11", "K", "P"].includes(f.rule))) continue;
    // Перерасход в последнем закрытом месяце (история итога, раунды 3–4): первая находка нормы
    // машины `STORY_OVER_NORM_PLATE` — «нарушение» (оценка перерасхода в итоге), остальные — «в
    // порядке». Без этого исход зависел бы от чётности находок нормы в прошлых месяцах.
    let verdict: DemoVerdict;
    if (f.rule === "N" && storyOverNorm.has(month)) {
      // «Нарушение» — только находке машины перерасхода истории (раунд 4): вторая машина выше
      // допуска, если появится, его не перехватит.
      const story = f.vehicle_id !== null && f.vehicle_id === storyOverNorm.get(month) && !overNormDecided.has(month);
      verdict = demoVerdict("N", story ? 1 : 0);
      if (story) overNormDecided.add(month);
    } else {
      const n = verdictCount.get(f.rule) ?? 0;
      verdictCount.set(f.rule, n + 1);
      verdict = demoVerdict(f.rule, n);
    }
    // Решение вынесено через несколько дней после конца месяца находки (не позже сегодня).
    const decidedAt = local(addDaysIso(lastDayOfMonth(`${month}-01`), 4), "10:30");
    const updated = await must(
      admin.from("fuel_audit_findings")
        .update({ status: verdict.status, note: verdict.note, status_by: ownerUserId, status_at: decidedAt < nowIso ? decidedAt : nowIso })
        .eq("id", f.id).eq("organization_id", companyId).select("id"),
      "finding verdict",
    ) as Array<{ id: string }>;
    if (updated.length !== 1) throw new SeedFuelError(`fuel: finding ${f.id} verdict not saved`);
  }
  const live = await must(
    admin.from("fuel_audit_findings").select("rule, status").eq("organization_id", companyId).eq("resolved_gone", false).limit(1000),
    "findings",
  ) as Array<{ rule: string; status: string }>;

  // ── Аудит по месяцам: начало аудита и «проверено» для всех месяцев до последнего завершённого ──
  // Последний завершённый месяц остаётся «ждёт счёт» (у его первой половины счёта нет), месяц
  // «сегодня» — «идёт месяц». Журнал — ПОСЛЕ пересчёта находок: мягкие находки, появившиеся
  // после закрытия, показывались бы как «после закрытия появилось». Время события ставит
  // база (триггер), задним числом его не поставить — поэтому порядок вставки важен.
  const invoicedStarts = new Set(invoiceRows.map((i) => i.period_from as string));
  const fullyInvoiced = [...new Set(invoiceRows.map((i) => (i.period_from as string).slice(0, 7)))]
    .filter((m) => invoicedStarts.has(`${m}-01`) && invoicedStarts.has(`${m}-16`));
  const monthPlan = demoMonthPlan(today, fullyInvoiced);
  let summarized = 0;
  if (monthPlan.auditStart) {
    await must(
      admin.from("fuel_audit_settings").upsert(
        { organization_id: companyId, audit_start_month: `${monthPlan.auditStart}-01`, reconcile_invoices: true },
        { onConflict: "organization_id" },
      ),
      "audit settings",
    );
    summarized = await closeDemoMonths(admin, { companyId, ownerUserId, tz, months: monthPlan.closed });
  }

  return {
    stations: COMPANY_STATIONS.length + DEPOT_STATIONS.length,
    prices: priceRows.length,
    statements: statementRows.length,
    transactions: txs.length,
    invoices: invoiceRows.length,
    dayMarks: markRows.length,
    unresolved: txs.filter((t) => t.resolution !== "resolved").length,
    recomputeChanged,
    findings: live.length,
    openFindings: live.filter((f) => f.status === "open").length,
    resolvedFindings: live.filter((f) => f.status !== "open").length,
    findingRules: [...new Set(live.map((f) => `${f.rule}:${f.status}`))].sort(),
    auditStart: monthPlan.auditStart,
    closedMonths: monthPlan.closed,
    summarizedMonths: summarized,
    warnings: storyWarnings({
      pinned: storyPinned,
      overNormDriver: overNormVehicleId
        ? driverAt(overNormVehicleId, local(`${addMonths(keepFrom, -1)}-15`, "12:00"))
        : null,
    }),
  };
}

/**
 * Закрыть прошлые месяцы демо так, как их закрыл бы человек кнопкой «Закрыть месяц»: событие
 * `closed` с итогом закрытия и замороженным итогом месяца (`closeEventDetails` — те же поля, что
 * пишет `closeMonth`). Итог считает ТОТ ЖЕ расчёт, что у приложения, без сессии
 * (`seedMonthClosings`): месяцы по порядку, поэтому серия «N-й месяц подряд» растёт, как у
 * живой фирмы. Сбой итога ночной сброс не роняет — месяц закрывается без итога; сбой записи
 * события — ошибка засева, как и раньше. Возвращает число месяцев с итогом.
 */
async function closeDemoMonths(
  admin: Admin,
  opts: { companyId: string; ownerUserId: string; tz: string; months: readonly string[] },
): Promise<number> {
  const { companyId, ownerUserId, tz } = opts;
  const months = [...opts.months].sort();
  const roles = demoStoryRoles(months);
  // Роль `otherStreak1`: расхождение счёта первой половины принято ДО закрытия, как у человека, —
  // иначе вид месяца (и итог) увидел бы половину «не сходится». Счёт больше строк на 2,10 € — см. счета выше.
  const diffMonth = months.find((m) => roles.get(m) === "otherStreak1");
  if (diffMonth) {
    await must(
      admin.from("fuel_audit_month_events").insert({
        organization_id: companyId,
        month: `${diffMonth}-01`,
        kind: "half_accepted",
        half: 1,
        vehicle_id: null,
        reason_code: "manual",
        reason: "Hoyer hat eine Servicegebühr berechnet, mit der Buchhaltung geklärt",
        details: { net_diff: ACCEPTED_HALF_DIFF },
        actor_id: ownerUserId,
      }),
      "month events half accepted",
    );
  }
  const closings = await seedMonthClosings(admin, companyId, tz, months);
  const notes = demoStoryNotes(months, months.flatMap((m) => {
    const sn = closings.get(m)?.summary;
    return sn ? [sn] : [];
  }));
  // По одному и по порядку: время события ставит база, и порядок закрытий — это порядок вставки.
  const closedEvent = (month: string, reason: string, details: Record<string, unknown>) =>
    must(
      admin.from("fuel_audit_month_events").insert({
        organization_id: companyId,
        month: `${month}-01`,
        kind: "closed",
        reason_code: "manual",
        reason,
        details,
        actor_id: ownerUserId,
      }),
      "month events insert",
    );
  for (const month of months) {
    const closing = closings.get(month);
    const reason = cleanReason(notes.get(month) ?? "");
    if (closing && roles.get(month) === "collected" && closing.summary) {
      // «Итог собран позже»: как у человека — сначала закрытие БЕЗ снимка, затем «Собрать итог»
      // (`collectMonthSummary`: то же закрытие со снимком и признаком `collected`).
      await closedEvent(month, "", closeEventDetails(closing.view, null, false));
      await closedEvent(month, "", closeEventDetails(closing.view, closing.summary, true));
      continue;
    }
    await closedEvent(
      month,
      reason,
      closing
        ? closeEventDetails(closing.view, closing.summary, false)
        : ({ excluded: 0, no_consumption: 0, accepted_halves: 0 } satisfies MonthCloseDetails),
    );
  }
  return months.filter((m) => closings.get(m)?.summary).length;
}
