// src/lib/fuel-audit/findings-server.ts — пересчёт находок аудита топлива (§ 5.4 спека, 158).
//
// Собирает контекст правил из базы, зовёт чистый движок (`runRules`) и кладёт результат в
// `fuel_audit_findings` по натуральному ключу `dedupe_key`. Сам ничего не решает про
// отклонения: вся логика правил — в `rules.ts`, здесь только сборка данных и запись.
//
// ПОЧЕМУ ВСЕГДА СЛУЖЕБНЫЙ КЛИЕНТ И ПОЧЕМУ НЕТ ОПЦИИ «КЛИЕНТ СЕССИИ». Страж update в 158
// запрещает сессии человека менять `details`, `severity`, `last_seen_at`, `resolved_gone`:
// результат счёта — не мнение человека. Пересчёт сессией отработал бы ровно один раз, на
// пустой таблице; со второго раза первый же upsert по существующему ключу свалил бы всю
// пачку с `fuel_audit_finding_recompute_only`. Это не недосмотр стража — так задумано
// (шапка 158), поэтому параметра `client` у этой функции нет вовсе.
//
// РАЗ КЛЮЧ СЛУЖЕБНЫЙ — ТА ЖЕ УЗОСТЬ, ЧТО У `recomputeQuietly` (recompute-server.ts):
//   • звать только ПОСЛЕ гарда вызывающего действия и подтверждённой записи;
//   • с 230 проход один на КОМПАНИЮ: данные топлива (заправки, находки, настройки) читаются
//     и пишутся только под головной организацией (`fuelHeadOf` от любой локации вызова), а
//     данные локаций — машины, одометр, закрепления, статусы, акты, туры, доска плана и
//     сотрудники — по локациям этой компании (`in organization_id`). Граница — список
//     локаций из `organizations` по голове, не ввод человека;
//   • пишутся только производные колонки находки, произвольного патча нет;
//   • `status`, `note`, `status_by`, `status_at`, `first_seen_at` не пишутся НИКОГДА —
//     память «мы это уже смотрели» и есть вся ценность таблицы (решение 36).
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { planVerdictLapses } from "./verdict-snapshot";
import { holidaysBetween, resolveFederalState } from "@/lib/scheduling/holidays";
import { fuelHeadOf } from "./fuel-org-server";
import { readMonthJournal, reopenClosedMonths } from "./month-reopen-server";
import { closedMonthsOf, frozenMonths, halvesOfMonths, passHalves, type JournalEvent, type ReopenHint } from "./month-reopen";
import { auditStartMonth } from "./month-server";
import { loadPlanContext, mergePlanContexts, planDays as planWorkdays, type PlanContext } from "@/lib/tourenplanung/period";
import { buildPlanDays, flexNormMap } from "./plan-attribution";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import { buildIntervals, consumptionForPeriod, type FuelRow, type Interval, type OdoPoint } from "./consumption";
import { parseAuditSettings } from "./audit-settings";
import { isAuditedProduct } from "./audited";
import { KM_EDGE_DAYS, monthBounds, monthKmPass, parseKmKey, type KmReading } from "./month-km";
import { halfKeyFor, runRules, type Finding, type RuleHandoverAct, type RulePeriod, type RuleTransaction, type RuleVehicle } from "./rules";
import { addDays, daysInMonth, invoicePeriodFor, sameLastYear } from "./period";
import { localToUtcIso } from "./normalize";
import { chunk, toNum, toNumOrNull } from "./recompute-diff";
import type { StatusEvent } from "@/lib/fleet/status-at";
import { driverOfVehicleOnDay, type AssignmentSpan } from "@/lib/fleet/driver-at";
import { buildA9Journal } from "./a9-kind";
import type { FuelProduct, FuelTransactionResolution, VacationWeek, VehicleFuelType } from "@/types/database";

/** Служебный клиент: RLS обойдён, границей остаётся `organization_id` в каждом запросе. */
type AdminDb = ReturnType<typeof createAdminClient>;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HALF_RE = /^(\d{4})-(\d{2})-H([12])$/;

/**
 * Запас окна чтения вокруг пересчитываемых половин, в сутках. Интервал одометра,
 * накрывающий границу периода, нужен ЦЕЛИКОМ: обрезанный интервал теряет и километры, и
 * литры сразу (они лежат в одной записи), поэтому потеря даёт «расхода нет», а не
 * завышенный расход — молчание, а не ложный упрёк. Два месяца, потому что обход одометра
 * месячный: соседняя точка с любой стороны в это окно попадает всегда.
 */
const WINDOW_MARGIN_DAYS = 62;
/** Строк в одной записи находок — как в пакетной вставке выписки. */
const WRITE_CHUNK = 200;
/** Значений в одном `in(...)`: длинный список ключей не влезает в адрес запроса. */
const KEYS_PER_QUERY = 100;
/**
 * Предохранитель от бесконечного цикла на испорченных датах. Двадцать пять лет половин —
 * заведомо больше любого осмысленного периода цены или выписки.
 */
const MAX_HALVES = 600;
/**
 * Календарных суток в одном чтении доски планирования. `planDays` обрывается на
 * четырёхстах днях, и триста календарных дают не больше двухсот шестидесяти плановых
 * даже при рабочей субботе — с запасом под порогом.
 */
const PLAN_CHUNK_DAYS = 300;
/** Кусков доски за один пересчёт: больше двадцати пяти лет плана не бывает. */
const MAX_PLAN_CHUNKS = 30;

// ── Чистая часть: то, что решается без базы и проверяется тестом ──────────────

/**
 * Границы половины счёта: датами (как в находке и в подписи на экране) и моментами.
 *
 * МОМЕНТЫ СЧИТАЕМ В ПОЯСЕ ОРГАНИЗАЦИИ, и это не мелочь: движок сравнивает `fromAt`/`toAt`
 * с моментами заправок и точек одометра, а `Date.parse("2026-09-16T00:00")` на сервере
 * (в облаке он живёт по UTC) означает 00:00 UTC — на два часа позже берлинской полуночи.
 * Заправка в 00:30 ночи 16 сентября уехала бы в первую половину месяца, а интервалы
 * расхода сдвинулись бы все разом. Испорченный ключ — `null`, а не выдуманный период.
 */
export function periodForHalf(half: string, tz: string): RulePeriod | null {
  const m = HALF_RE.exec(half);
  if (!m) return null;
  const [, y, mm, which] = m;
  const year = Number(y);
  const month = Number(mm);
  if (month < 1 || month > 12) return null;
  const second = which === "2";
  const from = second ? `${y}-${mm}-16` : `${y}-${mm}-01`;
  const to = second ? `${y}-${mm}-${String(daysInMonth(year, month)).padStart(2, "0")}` : `${y}-${mm}-15`;
  return {
    from,
    to,
    half,
    fromAt: localToUtcIso(`${from}T00:00`, tz),
    // Граница исключающая: начало следующих суток, а не «23:59» — последняя минута
    // периода не должна выпадать из-за точности колонки.
    toAt: localToUtcIso(`${addDays(to, 1)}T00:00`, tz),
  };
}

/**
 * Календарный месяц половины — период A11 с 09.12 (решение владельца №634): за полмесяца
 * расход скачет от того, куда попал полный бак, а за месяц сходится с «Аналитикой».
 * `half` у такого периода — ключ месяца «ГГГГ-ММ»: он же хвост ключа находки.
 */
export function monthPeriodForHalf(half: string, tz: string): RulePeriod | null {
  const m = HALF_RE.exec(half);
  if (!m) return null;
  const [, y, mm] = m;
  const month = Number(mm);
  if (month < 1 || month > 12) return null;
  const from = `${y}-${mm}-01`;
  const to = `${y}-${mm}-${String(daysInMonth(Number(y), month)).padStart(2, "0")}`;
  return {
    from,
    to,
    half: `${y}-${mm}`,
    fromAt: localToUtcIso(`${from}T00:00`, tz),
    toAt: localToUtcIso(`${addDays(to, 1)}T00:00`, tz),
  };
}

/**
 * A11 закрытого месяца пересчёт не трогает (№634): до 09.12 находка жила под ключом половины
 * («A11:veh:…:2026-11-H1»), теперь — месяца («…:2026-11»). Без этого правка в закрытом месяце
 * пометила бы прежние проверенные находки ушедшими и выдала месячную открытой — месяц открылся
 * бы из-за смены способа счёта, а не из-за новой причины. Месяц откроют по другой причине —
 * он перестанет быть закрытым, и находка перейдёт на месячный ключ обычным путём.
 */
export function isA11KeyOfClosedMonth(key: string, closedMonths: ReadonlySet<string>): boolean {
  const m = /^A11:veh:[^:]+:(\d{4}-\d{2})(?:-H[12])?$/.exec(key);
  return m !== null && closedMonths.has(m[1]);
}

/** Половины счёта, которых касаются эти даты (принимает и момент «ГГГГ-ММ-ДДTЧЧ:ММ»). */
export function halvesForDates(dates: readonly (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const value of dates) {
    if (typeof value !== "string") continue;
    const day = value.slice(0, 10);
    if (!ISO_DATE_RE.test(day)) continue;
    out.add(halfKeyFor(day));
  }
  return [...out].sort();
}

/**
 * Половины счёта, попадающие в отрезок дат включительно. Перевёрнутый отрезок считается
 * как прямой: пересчёт «выстрелил и забыл», и пустой ответ на перепутанные даты означал бы
 * молчаливый пропуск, а не заметную ошибку.
 */
export function halvesBetween(from: string, to: string): string[] {
  if (!ISO_DATE_RE.test(from) || !ISO_DATE_RE.test(to)) return [];
  const [start, end] = from <= to ? [from, to] : [to, from];
  const out: string[] = [];
  let cursor = start;
  for (let i = 0; i < MAX_HALVES && cursor <= end; i++) {
    out.push(halfKeyFor(cursor));
    cursor = addDays(invoicePeriodFor(cursor).to, 1);
  }
  return out;
}

/**
 * Половины вместе с соседями по обе стороны (ночной аудит 27.09). Интервал одометра почти
 * всегда пересекает 15-е число (обход месячный), и `consumption.ts` разносит его литры
 * пропорционально по обе стороны границы: импорт, аннулирование или перепривязка заправки
 * 14-го меняют перерасход и правдоподобие (P, N) и в СОСЕДНЕЙ половине. Без соседей её
 * находки оставались бы на старых литрах до следующего прохода по этой половине.
 */
export function withNeighbourHalves(halves: readonly string[]): string[] {
  const out = new Set<string>();
  for (const h of halves) {
    const m = HALF_RE.exec(h);
    if (!m) continue;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const part = m[3];
    const key = (yy: number, mm: number, p: string) => `${yy}-${String(mm).padStart(2, "0")}-H${p}`;
    const prevMonth = mo === 1 ? [y - 1, 12] : [y, mo - 1];
    const nextMonth = mo === 12 ? [y + 1, 1] : [y, mo + 1];
    out.add(h);
    if (part === "1") {
      out.add(key(prevMonth[0], prevMonth[1], "2"));
      out.add(key(y, mo, "2"));
    } else {
      out.add(key(y, mo, "1"));
      out.add(key(nextMonth[0], nextMonth[1], "1"));
    }
  }
  return [...out].sort();
}

/** Окно чтения точек одометра и заправок под интервалы расхода — шире периода (см. запас). */
export function contextWindow(
  halves: readonly string[],
  tz: string,
): { from: string; to: string; fromAt: string; toAt: string } | null {
  const periods = halves.map((h) => periodForHalf(h, tz)).filter((p): p is RulePeriod => p !== null);
  if (periods.length === 0) return null;
  const from = addDays(periods.reduce((a, p) => (p.from < a ? p.from : a), periods[0].from), -WINDOW_MARGIN_DAYS);
  const to = addDays(periods.reduce((a, p) => (p.to > a ? p.to : a), periods[0].to), WINDOW_MARGIN_DAYS);
  return { from, to, fromAt: localToUtcIso(`${from}T00:00`, tz), toAt: localToUtcIso(`${addDays(to, 1)}T00:00`, tz) };
}

/**
 * Сколько дней до начала половины движок отдаёт правилу A1 разбегом. День — потому что
 * порог A1 по умолчанию шесть часов, а пара прячется в первые часы после полуночи.
 * Сверху порог ничем не ограничен (человек задаёт его сам, см. `threshold`), поэтому
 * разбег считается от него: при 30 часах день назад снова разрезал бы пару границей.
 */
export function a1LookbackDays(a1Hours: number): number {
  const hours = Number.isFinite(a1Hours) && a1Hours > 0 ? a1Hours : 0;
  return Math.max(1, Math.ceil(hours / 24));
}

/**
 * Заправки половины счёта и отдельно — строки разбега перед ней.
 *
 * Два списка, а не один расширенный период: разбег нужен ОДНОМУ правилу A1 (пара
 * попёрек границы, 23:40 и 02:10). Расширь период — и A3, A4, A5, A6, A10 начнут
 * выдавать находки на строки чужой половины, которых на экране этой половины нет.
 *
 * Календарь местный, как в файле выписки: сравниваем `occurred_local`, а не момент
 * (та же граница, что у экранов в query.ts).
 */
export function splitHalfTransactions<T extends { occurred_local: string }>(
  rows: readonly T[],
  period: RulePeriod,
  lookbackDays: number,
): { transactions: T[]; lookback: T[] } {
  const from = `${period.from}T00:00`;
  const upper = `${addDays(period.to, 1)}T00:00`;
  const back = `${addDays(period.from, -Math.max(1, Math.trunc(lookbackDays)))}T00:00`;
  const transactions: T[] = [];
  const lookback: T[] = [];
  for (const r of rows) {
    if (r.occurred_local >= from && r.occurred_local < upper) transactions.push(r);
    else if (r.occurred_local >= back && r.occurred_local < from) lookback.push(r);
  }
  return { transactions, lookback };
}

/**
 * Половины ТЕКУЩЕГО и ПРЕДЫДУЩЕГО календарного месяца — окно, в котором пересчитывается
 * K (решение 45; с 12.10 единица K — месяц, поэтому окно тоже в месяцах). Норма тура
 * хранится БЕЗ истории: пересчёт старых периодов переписал бы числа под уже закрытым
 * разбором, а снижение нормы рождало бы новые находки там, где срок возражения Hoyer
 * давно вышел. Это же окно получают действия, меняющие норму, километры водителя,
 * закрепление или план (сотрудники, туры, автопарк, импорт): заполнил норму 20 октября
 * ради сентября — сентябрь пересчитается. Испорченная дата — пустой список.
 */
export function currentAndPreviousHalves(today: string): string[] {
  if (!ISO_DATE_RE.test(today)) return [];
  return kWindowMonths(today).flatMap((m) => [`${m}-H1`, `${m}-H2`]);
}

/** Месяцы окна K: предыдущий и текущий, по возрастанию. */
export function kWindowMonths(today: string): string[] {
  if (!ISO_DATE_RE.test(today)) return [];
  const current = today.slice(0, 7);
  const previous = addDays(`${current}-01`, -1).slice(0, 7);
  return [previous, current];
}

/**
 * Месяцы, за которые этот прогон считает K: месяц в окне (`kWindowMonths`), в прогон
 * попала ХОТЯ БЫ ОДНА его половина (K считается за месяц целиком, какую половину ни
 * тронули) либо примыкающая половина соседнего месяца, и месяц НЕ ЗАКРЫТ. Закрытый месяц K не пересчитывает: норма без истории
 * переписала бы норму и процент под уже подписанным решением (прогулка 12.10, п. 6);
 * открытый снова месяц считается заново.
 */
export function kMonthsOf(halves: readonly string[], today: string, closed: ReadonlySet<string> = new Set()): string[] {
  const touched = new Set<string>();
  for (const h of halves) {
    const month = h.slice(0, 7);
    touched.add(month);
    // Норма месяца считается по дням плана между двумя показаниями, а показание может
    // стоять до `KM_EDGE_DAYS` за границей месяца. Правка плана на 2–3-е число меняет норму
    // ПРОШЛОГО месяца, на 28–30-е — следующего: сосед считается тронутым (/qa 12.10).
    touched.add(addDays(`${month}-01`, h.endsWith("-H1") ? -1 : 32).slice(0, 7));
  }
  return kWindowMonths(today).filter((m) => touched.has(m) && !closed.has(m));
}

/**
 * Окно чтения доски планирования — по месяцам, где K ВООБЩЕ считается, с запасом
 * `KM_EDGE_DAYS` наружу (показание может стоять за границей месяца, и дни плана до него
 * входят в норму) и не дальше сегодня: будущие дни плана ни в чей пробег не входят.
 * `null` — «доску не читаем вовсе»: читать её, отпуска и больничные ради чисел,
 * которые никто не спросит, — десятки кусков по триста дней в мусор.
 */
export function kPlanWindow(months: readonly string[], today: string): { from: string; to: string } | null {
  if (months.length === 0) return null;
  const sorted = [...months].sort();
  const from = addDays(monthBounds(sorted[0]).from, -KM_EDGE_DAYS);
  const end = addDays(monthBounds(sorted[sorted.length - 1]).to, KM_EDGE_DAYS);
  return { from, to: end < today ? end : today };
}

/**
 * Тот же период ПРОШЛОГО года — запасная граница A11 (решение 53). Половины
 * счёта год назад той же формы (1–15 / 16–конец), поэтому длину февраля и
 * високосный год считает `sameLastYear`, а не арифметика на месте.
 */
export function lastYearPeriodForHalf(half: string, tz: string): RulePeriod | null {
  const p = periodForHalf(half, tz);
  if (!p) return null;
  const back = sameLastYear({ from: p.from, to: p.to, preset: p.from.endsWith("-01") ? "invoice_1_15" : "invoice_16_end" });
  return periodForHalf(halfKeyFor(back.from), tz);
}

// Правило «кто вёл машину в этот день» живёт в `@/lib/fleet/driver-at`: тот же
// вопрос задаёт экран обходов («кто был на машине во время осмотра»), а два ответа
// на один вопрос — худший вид расхождения. Здесь оставлен реэкспорт: ожидание по
// турам (§ 5.7) считается ровно этим правилом, и читающему этот файл незачем
// угадывать, откуда оно взялось.
export { driverOfVehicleOnDay, type AssignmentSpan };

/** Строка таблицы находок — ТОЛЬКО производные колонки. */
export type FindingRow = {
  organization_id: string;
  rule: string;
  severity: Finding["severity"];
  subject_kind: Finding["subjectKind"];
  transaction_id: string | null;
  vehicle_id: string | null;
  card_id: string | null;
  period_from: string | null;
  period_to: string | null;
  // prev_decided / prev_status — след погашенного решения (verdict-snapshot.ts); правила их не пишут.
  details: Record<string, string | number | Record<string, string | number>>;
  dedupe_key: string;
  last_seen_at: string;
  resolved_gone: boolean;
};

/**
 * Находка движка → строка для upsert. Колонок памяти (`status`, `note`, `status_by`,
 * `status_at`, `first_seen_at`) здесь нет намеренно: при конфликте PostgREST обновляет
 * ровно те колонки, что пришли в строке, поэтому отсутствующие переживают пересчёт, а при
 * первой вставке берут умолчание схемы («open», пусто, `now()`). Необязательные колонки,
 * наоборот, перечислены всегда явным `null`: пакетная вставка строится по ОБЪЕДИНЕНИЮ
 * ключей строк, и пусть NULL будет нашим решением, а не побочным эффектом состава пачки.
 */
export function findingRow(orgId: string, f: Finding, seenAt: string): FindingRow {
  return {
    organization_id: orgId,
    rule: f.rule,
    severity: f.severity,
    subject_kind: f.subjectKind,
    transaction_id: f.transactionId ?? null,
    vehicle_id: f.vehicleId ?? null,
    card_id: f.cardId ?? null,
    period_from: f.periodFrom ?? null,
    period_to: f.periodTo ?? null,
    details: f.details,
    dedupe_key: f.dedupeKey,
    last_seen_at: seenAt,
    // Находка снова жива: если её когда-то пометили ушедшей, пометку снимаем.
    resolved_gone: false,
  };
}

/**
 * Один ключ — одна строка в пачке. Ключ `A2:veh:<id>:no_tank` намеренно без половины
 * («бак не задан» — свойство карточки машины, а не месяца), поэтому пересчёт двух половин
 * сразу выдаёт его дважды. Postgres на такую пачку отвечает «ON CONFLICT DO UPDATE cannot
 * affect row a second time» и отвергает её ЦЕЛИКОМ — вместе со всеми остальными находками.
 * Побеждает последняя: половины идут по возрастанию, значит самая свежая.
 */
export function dedupeFindings(findings: readonly Finding[]): Finding[] {
  const byKey = new Map<string, Finding>();
  for (const f of findings) byKey.set(f.dedupeKey, f);
  return [...byKey.values()];
}

/** Сохранённая находка глазами пересчёта: ключ, к какой половине относится, жива ли. */
export type StoredFinding = { dedupe_key: string; period_from: string | null; resolved_gone: boolean };

/** Она же с памятью решения (250): статус, снимок на момент решения и текущие details. */
export type StoredFindingVerdict = StoredFinding & {
  id: string;
  status: string;
  status_at: string | null;
  decided_details: Record<string, string | number> | null;
  details: Record<string, string | number | Record<string, string | number>> | null;
};

/**
 * Ключи находок, которые пересчёт обязан пометить ушедшими: они лежат в ПЕРЕСЧИТАННОЙ
 * половине, а движок их больше не выдал. Находки других половин не трогаем — про них этот
 * прогон ничего не знает, и пометка означала бы закрытый разбор, которого не было. Находку
 * без периода отнести не к чему, поэтому она тоже остаётся как есть.
 *
 * ОТДЕЛЬНО — K. Оно считается за месяц и только там, где расчёт ДАЛ ОТВЕТ: `kAnswered` —
 * пары «месяц|машина», по которым этот прогон получил факт и норму (исход «выше» либо «в
 * норме»). Только у них гаснут ключи K месяца, которых прогон не выдал, — и месячный, и
 * оба прежних половинных (`…-H1`, `…-H2`), какая бы половина ни была в прогоне. Машина,
 * по которой расчёт промолчал (нет показаний, пробелы в нормах, месяц закрыт или вне
 * окна), свои находки сохраняет: «мы это смотрели и это ушло» нельзя говорить про то,
 * что прогон даже не смог посчитать. Одно исключение — МЕСЯЧНАЯ находка, у которой
 * пропала опора (`kUnsupported`: двух показаний за месяц больше нет): её выдал этот же
 * расчёт, и висеть с километрами аннулированного показания она не должна.
 */
export function keysToMarkGone(
  stored: readonly StoredFinding[],
  produced: ReadonlySet<string>,
  halves: ReadonlySet<string>,
  kAnswered: ReadonlySet<string> = new Set(),
  kUnsupported: ReadonlySet<string> = new Set(),
): string[] {
  const out: string[] = [];
  for (const row of stored) {
    if (row.resolved_gone) continue; // уже помечена — второй раз не пишем
    if (produced.has(row.dedupe_key)) continue;
    if (row.dedupe_key.startsWith("K:")) {
      const k = parseKmKey(row.dedupe_key);
      if (!k) continue;
      const pair = `${k.month}|${k.vehicleId}`;
      // Месячный ключ («…:2026-09») гаснет и когда у расчёта пропала опора — см.
      // `monthKmPass.unsupported`; половинный («…-H1/-H2») — только при ответе.
      const monthly = row.dedupe_key.endsWith(`:${k.month}`);
      if (kAnswered.has(pair) || (monthly && kUnsupported.has(pair))) out.push(row.dedupe_key);
      continue;
    }
    // Месячный A11 (№634) лежит с period_from = 1-е число, а пересчитать могли и только
    // вторую половину — находка того же месяца гаснет при пересчёте любой из двух.
    const a11Month = /^A11:veh:[^:]+:(\d{4}-\d{2})$/.exec(row.dedupe_key)?.[1];
    if (a11Month) {
      if (halves.has(`${a11Month}-H1`) || halves.has(`${a11Month}-H2`)) out.push(row.dedupe_key);
      continue;
    }
    if (!row.period_from || !ISO_DATE_RE.test(row.period_from)) continue;
    if (!halves.has(halfKeyFor(row.period_from))) continue;
    out.push(row.dedupe_key);
  }
  return out;
}

/**
 * Расход того же периода прошлого года по машинам и продуктам — запасная граница A11
 * (решение 53). «Прочее» сравнивать не с чем; AdBlue вне аудита (12.11) — его прошлогодний
 * «расход» не считается, чтобы ни одно место аудита не знало «расхода AdBlue».
 */
export function lastYearConsumption(
  vehicleIds: readonly string[],
  intervals: Readonly<Record<string, Interval[]>>,
  back: { fromAt: string; toAt: string },
): Record<string, Partial<Record<FuelProduct, number>>> {
  const out: Record<string, Partial<Record<FuelProduct, number>>> = {};
  for (const id of vehicleIds) {
    const ivs = intervals[id] ?? [];
    for (const product of new Set<FuelProduct>(ivs.flatMap((iv) => iv.byProduct.map((p) => p.product)))) {
      if (product === "other" || !isAuditedProduct(product)) continue;
      const per = consumptionForPeriod(ivs, product, back.fromAt, back.toAt);
      if (!per || per.consumption === null || per.consumption <= 0) continue;
      (out[id] ??= {})[product] = per.consumption;
    }
  }
  return out;
}

/**
 * Правила «одна находка на ключ — худший продукт»: машина за половину (N, A11), карта за день
 * (A8). Пока AdBlue был в аудите, ключ мог держать он.
 */
const WORST_PRODUCT_RULES: ReadonlySet<string> = new Set(["N", "A11", "A8"]);

/**
 * Ключи, которые пересчёт в ЗАКРЫТОМ месяце не трогает вовсе (решение владельца 12.11: «у
 * закрытых аудитов после обновления не должно быть конфликтов»). AdBlue вне аудита, и у
 * N/A11/A8 под ключом, который держала находка AdBlue, движок может выдать находку ДРУГОГО
 * продукта: дизельный перерасход стоял за мочевиной, потому что правило называет худший
 * продукт. Перепиши её в закрытом месяце — решение по AdBlue погасло бы (числа дизеля больше),
 * жёсткий A8 открыл бы месяц, «решений изменилось после закрытия» сдвинулось бы. Поэтому такая
 * строка остаётся ТОЧНО как есть: не пишется, не гасится, не помечается ушедшей. Нет новой
 * находки под ключом (машина или карта только с AdBlue) — ключа здесь нет, и обычная пометка
 * «больше не актуально» его уберёт. Месяц откроют по другой причине — он перестанет быть
 * закрытым, и дизельная находка займёт ключ и попадёт на разбор обычным путём.
 * `closedMonths` — месяцы, закрытые сейчас по журналу (`closedMonthsOf`).
 */
export function keysHeldInClosedMonths(
  rows: readonly { dedupe_key: string; rule: string; period_from: string | null; details: Record<string, unknown> }[],
  storedByKey: ReadonlyMap<string, { details: Record<string, unknown> | null }>,
  closedMonths: ReadonlySet<string>,
): Set<string> {
  const held = new Set<string>();
  if (closedMonths.size === 0) return held;
  const outOfAudit = (p: unknown) => typeof p === "string" && !isAuditedProduct(p as FuelProduct);
  for (const row of rows) {
    if (!WORST_PRODUCT_RULES.has(row.rule) || !row.period_from) continue;
    if (!closedMonths.has(row.period_from.slice(0, 7))) continue;
    const prev = storedByKey.get(row.dedupe_key);
    if (!prev || !outOfAudit(prev.details?.product)) continue;
    if (outOfAudit(row.details.product)) continue;
    held.add(row.dedupe_key);
  }
  return held;
}

/**
 * Открытые МЯГКИЕ находки, которые были помечены ушедшими и выданы правилами снова. Upsert
 * намеренно не трогает `first_seen_at` и `status_at`, поэтому вернувшаяся находка выглядела бы
 * старой: в закрытом месяце она шла бы в «осталось N» и открывала его, хотя появилась после
 * закрытия. Таким строкам проход ставит `status_at` = сейчас (и снимает `status_by`, как при
 * погасшем решении) — тогда `isLateSoft` относит их к «после закрытия появилось».
 */
export function idsBackFromGone(
  rows: readonly { dedupe_key: string; severity: string }[],
  storedByKey: ReadonlyMap<string, { id: string; status: string; resolved_gone: boolean }>,
): string[] {
  const out: string[] = [];
  for (const row of rows) {
    if (row.severity !== "soft") continue;
    const prev = storedByKey.get(row.dedupe_key);
    if (prev && prev.resolved_gone && prev.status === "open") out.push(prev.id);
  }
  return out;
}

// ── Данные локации машины (230): чистая часть пересчёта на компанию ──────────

/** Локация компании в той части, что нужна правилам: земля и рабочая неделя. */
export type CompanyLocation = {
  id: string;
  parent_id: string | null;
  federal_state: string | null;
  vacation_week: VacationWeek | null;
};

/**
 * Рабочая неделя локации для доски плана. Неделя пишется в компанию (`setOrgVacationWeek`) —
 * оттуда и читается, иначе в депо рабочая суббота выглядела бы неприменённой и Stammfahrer
 * «не ездил» бы по субботам. Нет у головы — своя локации, иначе пн–пт.
 */
export function locationWeek(loc: Pick<CompanyLocation, "vacation_week">, head: Pick<CompanyLocation, "vacation_week"> | null): VacationWeek {
  return head?.vacation_week ?? loc.vacation_week ?? "mon_fri";
}

/**
 * Праздники каждой локации компании: земля своя, иначе головной (`resolveFederalState`).
 * Земля не задана ни там, ни там — ПУСТАЯ карта, и A5 молчит (решение 37): выдуманные
 * праздники дали бы находку на каждого, кто заправился в обычный рабочий день.
 * Головная тоже в ответе — её карта действует для заправок без машины (прогулка п. 7).
 */
export function locationHolidays(
  locations: readonly CompanyLocation[],
  headId: string,
  years: readonly number[],
): Map<string, ReadonlyMap<string, string>> {
  const head = locations.find((l) => l.id === headId) ?? null;
  const span = years.filter(Number.isFinite);
  const out = new Map<string, ReadonlyMap<string, string>>();
  const byState = new Map<string, ReadonlyMap<string, string>>();
  for (const loc of locations) {
    const state = resolveFederalState(loc, loc.id === headId ? null : head);
    if (!state || span.length === 0) {
      out.set(loc.id, new Map());
      continue;
    }
    // Одна земля — одна карта: у пяти депо Бранденбурга праздники не считаются пять раз.
    let map = byState.get(state);
    if (!map) {
      map = holidaysBetween(Math.min(...span), Math.max(...span), state);
      byState.set(state, map);
    }
    out.set(loc.id, map);
  }
  if (!out.has(headId)) out.set(headId, new Map());
  return out;
}

/**
 * Машина → праздники земли ЕЁ локации. Локации нет в карте (машина вне списка компании —
 * быть не должно) — праздники головной, а не «праздников нет»: молчание A5 было бы
 * незаметной дырой, а земля головы — то же правило, что у заправки без машины.
 */
export function vehicleHolidayMaps(
  vehicles: readonly { id: string; organization_id: string }[],
  byLocation: ReadonlyMap<string, ReadonlyMap<string, string>>,
  fallback: ReadonlyMap<string, string>,
): Record<string, ReadonlyMap<string, string>> {
  const out: Record<string, ReadonlyMap<string, string>> = {};
  for (const v of vehicles) out[v.id] = byLocation.get(v.organization_id) ?? fallback;
  return out;
}

// ── Серверная часть: сборка контекста и запись ───────────────────────────────

const TX_COLUMNS =
  "id, tx_key, card_number_raw, card_id, employee_id, vehicle_id, resolution, occurred_at, occurred_local, liters, product, price_id, doc_statement_id";

type TxRow = {
  id: string;
  tx_key: string;
  card_number_raw: string;
  card_id: string | null;
  employee_id: string | null;
  vehicle_id: string | null;
  resolution: FuelTransactionResolution;
  occurred_at: string;
  occurred_local: string;
  liters: number | string;
  product: FuelProduct;
  price_id: string | null;
  doc_statement_id: string | null;
};

type VehicleRow = {
  id: string;
  /** Локация машины: её одометр, туры, земля и группа сравнения A11 (230). */
  organization_id: string;
  status: string;
  make: string | null;
  model: string | null;
  vehicle_type: string | null;
  /** Текущее закрепление — запасной ответ, когда истории у машины нет вовсе. */
  assigned_employee_id: string | null;
  fuel_type: VehicleFuelType;
  tank_liters: number | string | null;
  adblue_tank_liters: number | string | null;
  battery_kwh: number | string | null;
  avg_fuel_consumption: number | string | null;
  avg_kwh_consumption: number | string | null;
  avg_adblue_consumption: number | string | null;
};

type OdoRow = { vehicle_id: string; odometer: number | string; recorded_at: string; source: string };
type StatusRow = { vehicle_id: string; previous_status: string | null; new_status: string; created_at: string };
type HandoverRow = { vehicle_id: string; submitted_at: string; from_employee_id: string | null; to_employee_id: string | null };
type TourRow = { id: string; km_norm: number | string | null };
type EmpRow = { id: string; extra_km: number | string | null; is_flex: boolean | null };
type CardStartRow = { card_id: string; occurred_on: string };
type AssignmentRow = { vehicle_id: string; employee_id: string; assigned_at: string; released_at: string | null; start_known: boolean };
/** Заправка глазами интервалов расхода — и своя, и прошлогодняя. */
type FuelTxRow = { vehicle_id: string | null; occurred_at: string; liters: number | string; product: FuelProduct };

function failed(what: string, error: { message: string } | null): void {
  // Неполный контекст — это находки, посчитанные по половине данных: правило «залито
  // больше бака» промолчало бы просто потому, что машина не доехала до выборки.
  if (error) throw new Error(`fuel-audit findings ${what}: ${error.message}`);
}

function groupBy<T, K extends string>(rows: readonly T[], key: (row: T) => K | null): Record<K, T[]> {
  const out = {} as Record<K, T[]>;
  for (const row of rows) {
    const k = key(row);
    if (k === null) continue;
    (out[k] ??= []).push(row);
  }
  return out;
}

/**
 * Интервалы расхода по машинам: точки одометра режут время, заправки раскладываются по
 * кускам. Одна точка расхода не даёт — такая машина в карту не попадает вовсе. Тем же
 * порядком считается и прошлый год (запасная граница A11), поэтому это функция, а не
 * кусок тела пересчёта: два расклада обязаны быть одним и тем же расчётом.
 */
function intervalsByVehicle(
  vehicleIds: readonly string[],
  points: readonly OdoRow[],
  rows: readonly FuelTxRow[],
): Record<string, Interval[]> {
  const fuelByVehicle = groupBy<FuelTxRow, string>(rows, (r) => r.vehicle_id);
  const pointsByVehicle = groupBy<OdoRow, string>(points, (r) => r.vehicle_id);
  const out: Record<string, Interval[]> = {};
  for (const id of vehicleIds) {
    const pts: OdoPoint[] = (pointsByVehicle[id] ?? []).map((p) => ({
      recordedAt: p.recorded_at,
      odometer: toNum(p.odometer),
      source: p.source,
    }));
    if (pts.length < 2) continue;
    const fuel: FuelRow[] = (fuelByVehicle[id] ?? []).map((r) => ({
      occurredAt: r.occurred_at,
      liters: toNum(r.liters),
      product: r.product,
    }));
    out[id] = buildIntervals(pts, fuel);
  }
  return out;
}

/** Локация компании глазами пересчёта: земля, неделя и пояс (230). */
type CompanyOrgRow = CompanyLocation & { timezone: string | null };

/**
 * Головная организация и все её локации — одной выборкой. Список строится из
 * `organizations` по голове, а не из ввода человека: это и есть граница всех чтений
 * данных локаций ниже (машины, одометр, туры, план, закрепления).
 */
async function loadCompany(db: AdminDb, head: string): Promise<{ head: CompanyOrgRow | null; orgs: CompanyOrgRow[] }> {
  const { data, error } = await db.from("organizations")
    .select("id, parent_id, federal_state, vacation_week, timezone")
    .or(`id.eq.${head},parent_id.eq.${head}`).limit(100);
  failed("company", error);
  const orgs = ((data ?? []) as CompanyOrgRow[])
    // Только сама голова и её депо: строка под чужим parent_id сюда не попадёт.
    .filter((o) => o.id === head || o.parent_id === head);
  return { head: orgs.find((o) => o.id === head) ?? null, orgs };
}

/**
 * План окна — дни туров, люди, отсутствия и отметки листа курьеров — ПО ЛОКАЦИИ: доска и
 * туры у каждого депо свои, и неделя (рабочая суббота) читается так же, как в самой доске.
 * Окно режем на куски: `planDays` внутри `loadPlanContext` обрывается на четырёхстах днях,
 * и полный проход по трёхлетней истории потерял бы старые дни МОЛЧА — ожидание там
 * просто исчезло бы.
 *
 * Провал чтения доски не роняет весь пересчёт, но и пустым планом не притворяется: `null`
 * значит «плана не знаем», и правило K в этом проходе не считается вовсе (его находки
 * остаются как были). Пустой план превратил бы каждую машину в «перепробег». Остальные
 * правила от плана не зависят.
 */
async function loadPlanDays(
  db: AdminDb,
  orgId: string,
  from: string,
  to: string,
  today: string,
  week: VacationWeek,
  tz: string,
): Promise<PlanContext | null> {
  const parts: PlanContext[] = [];
  try {
    for (let start = from, guard = 0; start <= to && guard < MAX_PLAN_CHUNKS; guard++) {
      const end = addDays(start, PLAN_CHUNK_DAYS - 1);
      const stop = end < to ? end : to;
      // Доска читается клиентом сессии по типу, но сессии здесь нет и быть не может:
      // план смотрит отпуска и больничные, а они роли «топливо» закрыты (решение 57).
      parts.push(await loadPlanContext(db as unknown as Parameters<typeof loadPlanContext>[0], orgId, start, stop, today, week, tz));
      start = addDays(stop, 1);
    }
  } catch (e) {
    console.error("[fuel-audit] findings plan days", orgId, e);
    return null;
  }
  return mergePlanContexts(parts);
}

/**
 * Первая и последняя живая точка одометра компании — границы для половин полного
 * прохода. Два запроса по одной строке вместо чтения всего журнала: даты между ними
 * восстанавливает `halvesBetween`, а перечислять каждую точку незачем.
 * Ошибку не роняем наружу: без одометра полный проход всё равно посчитает половины
 * заправок — это сужение, а не ложь.
 */
async function odometerSpan(db: AdminDb, orgIds: readonly string[]): Promise<{ from: string; to: string } | null> {
  const pick = async (ascending: boolean) => {
    const { data, error } = await db
      .from("vehicle_odometer_entries")
      .select("recorded_at")
      .in("organization_id", [...orgIds])
      .is("voided_at", null)
      .order("recorded_at", { ascending })
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error("[fuel-audit] findings odometer span", error.message);
      return null;
    }
    return data?.recorded_at ?? null;
  };
  const [first, last] = await Promise.all([pick(true), pick(false)]);
  if (!first || !last) return null;
  return { from: first.slice(0, 10), to: last.slice(0, 10) };
}

export type RecomputeFindingsResult = {
  written: number;
  gone: number;
  failed: number;
  /** Половины, которые этот проход пересчитал. */
  halves?: string[];
};

/**
 * Необязательное у пересчёта: половины, подсказка о документе, «закрытые месяцы не трогать» и
 * `includeFrozen` — полный пересчёт «включая закрытые» (догнать месяц после сбоя фонового
 * прохода): заморозка закрытых месяцев после смены порогов на него не действует.
 */
export type RecomputeFindingsOpts = { halves?: string[]; reopenHint?: ReopenHint; skipClosed?: boolean; includeFrozen?: boolean };

/**
 * Пересчёт находок КОМПАНИИ. `orgId` — любая её локация (голова или депо): данные топлива
 * с 230 лежат в голове, поэтому вход приводится к голове здесь, а вызовы из всех модулей
 * (передача карты, закрепление, обход, туры…) не меняются. `halves` — половины счёта
 * («2026-09-H2»), которых коснулось действие; без них пересчитывается всё, что есть («Повторить»
 * у предупреждения — `recomputeAuditNow`, передача карты — она меняет привязку по всей истории).
 *
 * ОДИН ПРОХОД НА КОМПАНИЮ (230, прогулка п. 1, 7, 8). Правила периода (P, N, A11, K) — по
 * машинам ВСЕХ локаций; то, что привязано к локации, берётся по локации машины: одометр,
 * туры и доска плана (у каждого депо свои), земля для праздников (A5 и вычет в K), группа
 * сравнения A11 (ключ несёт локацию машины — городское депо с загородным не сравниваем).
 * Заправка без машины судится по земле головной. Настройки аудита — строка головы. Пояс
 * периодов — головы: половина счёта одна на фирму, из какой локации ни позови.
 *
 * ПУСТОЙ СПИСОК `halves` ЗНАЧИТ «НЕЧЕГО СЧИТАТЬ», а не «посчитать всё»: даты приходят из
 * формы, и `halvesBetween` на испорченной дате отдаёт пустой список. Иначе опечатка в
 * периоде цены запускала бы полный проход по всей истории компании.
 *
 * ЗАКРЫТЫЕ МЕСЯЦЫ (спек 2026-10-11, § 3.7). После записи проход проверяет закрытые месяцы,
 * половины которых он тронул: появились хвосты — месяц открывается снова, причина выводится
 * из того, что блокирует. `reopenHint` — период и номер документа от импорта и отката счёта
 * или выписки. `skipClosed` — для смены порогов и полного пересчёта: половины закрытых
 * месяцев из прохода исключаются (их находки остаются такими, какими их проверили), а полный
 * проход идёт от начала аудита до текущего месяца.
 *
 * ЗАМОРОЗКА (решение 11). Проход не трогает месяц, закрытый ДО последней смены порогов
 * (`frozenMonths` по `thresholds_changed_at`): иначе правка тура или передача карты переписала
 * бы его находки по новым порогам и открыла его. `reopenHint` размораживает только месяцы,
 * которые пересекает период документа: такой месяц открывается по настоящей причине и
 * считается по нынешним порогам, а соседние половины чужого замороженного месяца остаются
 * как есть. `includeFrozen` заморозку снимает целиком.
 */
export async function recomputeFindings(
  orgId: string,
  tz: string,
  opts: RecomputeFindingsOpts = {},
): Promise<RecomputeFindingsResult> {
  const empty: RecomputeFindingsResult = { written: 0, gone: 0, failed: 0 };
  let scoped = opts.halves === undefined ? null : [...new Set(opts.halves)].filter((h) => HALF_RE.test(h)).sort();
  if (scoped !== null && scoped.length === 0) return empty;
  const db = createAdminClient();
  // Голова компании — владелец данных топлива (230); локации — граница чтений машин.
  const head = await fuelHeadOf(orgId);
  const company = await loadCompany(db, head);
  const companyIds = company.orgs.length > 0 ? company.orgs.map((o) => o.id) : [head];
  const zone = company.head?.timezone || tz;

  // Строка настроек — до остального (читается один раз, пороги правил ниже берутся из неё же):
  // по её `thresholds_changed_at` решается заморозка месяцев. Строки
  // может не быть вовсе — она появляется при первом сохранении (решение 20). Тогда действуют
  // умолчания кода, и создавать её здесь нельзя. Журнал месяцев — одно лёгкое чтение на проход
  // (его же получает проверка «открыть снова» в конце). Не прочитался — исключение, а не «закрытых нет»: иначе
  // смена порогов переписала бы находки закрытого месяца и открыла его.
  const limited = opts.skipClosed || !opts.includeFrozen;
  // Журнал читаем и у прохода «включая закрытые»: ему он нужен только для одного — ключей
  // закрытых месяцев, которые нельзя отдать другому продукту (`keysHeldInClosedMonths`).
  // Заморозку, K и проверку «открыть снова» такой проход по-прежнему ведёт без журнала.
  const [settingsRow, fullJournal] = await Promise.all([
    db.from("fuel_audit_settings").select("*").eq("organization_id", head).maybeSingle(),
    readMonthJournal(head),
  ]);
  const journal: JournalEvent[] | null = limited ? fullJournal : null;
  failed("settings", settingsRow.error);
  let excluded = new Set<string>();
  if (opts.skipClosed) {
    excluded = closedMonthsOf(journal ?? []);
    if (scoped === null) {
      // Полный проход — от начала аудита до текущего месяца. Начала нет (ни настройки, ни
      // заправок) — остаётся проход по всему, где есть данные, минус закрытые месяцы.
      const start = await auditStartMonth(head);
      if (start) scoped = halvesOfMonths(start, todayIn(zone).slice(0, 7));
    }
  } else if (journal) {
    // После смены порогов НАХОДКИ замороженного месяца рядовой проход не трогает: не пишет,
    // не гасит решений и не помечает ушедшими, пока месяц не откроют (счёт или выписка его
    // периода, возврат решения, вручную). Целиком его пересчитывают только проход с подсказкой
    // о документе его периода и платформенный полный пересчёт (`includeFrozen`). Закрытие
    // месяца заморозку не обходит и не должно: его пересчёт идёт, пока месяц ещё открыт, а
    // открытый месяц не заморожен. Но ПРОВЕРКА «открыть снова» идёт и по замороженным половинам
    // (`passHalves`): пропавшее показание или изменившийся счёт — хвост и у такого месяца.
    excluded = frozenMonths(journal, (settingsRow.data?.thresholds_changed_at as string | null | undefined) ?? null);
  }
  // Подсказка о документе размораживает только месяцы своего периода; при `skipClosed` её нет.
  const hintForPass = opts.skipClosed ? null : opts.reopenHint ?? null;
  // Закрытый месяц с хвостами открывается снова (§ 3.7) — по ЗАПРОШЕННЫМ половинам, в том
  // числе замороженным и когда считать нечего. Отказ записи результат прохода не портит: месяц
  // и без события показывается «открыт снова» (§ 3.4). Журнал прохода уже прочитан: он лишь
  // отбирает месяцы, решает свежее чтение месяца.
  const checkReopen = async (check: readonly string[]): Promise<void> => {
    if (check.length === 0) return;
    try {
      await reopenClosedMonths(head, zone, check, opts.reopenHint ?? null, journal ?? undefined);
    } catch (e) {
      console.error("[fuel-audit] findings month reopen", e);
    }
  };
  let scopedCheck: string[] = [];
  if (scoped !== null) {
    const pass = passHalves(scoped, excluded, hintForPass, Boolean(opts.skipClosed));
    scoped = pass.compute;
    scopedCheck = pass.check;
    if (scoped.length === 0) {
      await checkReopen(scopedCheck);
      return empty;
    }
  }
  const scopedWindow = scoped ? contextWindow(scoped, zone) : null;

  // Первая волна: всё, что не зависит от состава половин.
  const [txs, stored, vehicles, statusEvents, tours, employees, assignments, tourSettings, cardStarts] = await Promise.all([
    readAll<TxRow>((from, to) =>
      scopedWindow
        ? db.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", head).is("voided_at", null)
            // Аннулированные строки движок не видит: «этой строки не было» (решение 15).
            .gte("occurred_local", `${scopedWindow.from}T00:00`).lt("occurred_local", `${addDays(scopedWindow.to, 1)}T00:00`)
            .order("occurred_at").order("id").range(from, to)
        : db.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", head).is("voided_at", null)
            .order("occurred_at").order("id").range(from, to),
    ),
    readAll<StoredFindingVerdict>((from, to) =>
      scopedWindow
        ? db.from("fuel_audit_findings").select("id, dedupe_key, period_from, resolved_gone, status, status_at, decided_details, details").eq("organization_id", head)
            .gte("period_from", scopedWindow.from).lte("period_from", scopedWindow.to).order("id").range(from, to)
        : db.from("fuel_audit_findings").select("id, dedupe_key, period_from, resolved_gone, status, status_at, decided_details, details").eq("organization_id", head)
            .order("id").range(from, to),
    ),
    // Марка, модель и тип машины — признаки группы сравнения (A11, § 5.5); закрепление —
    // запасной ответ на «кто вёл её в этот день», когда журнала закреплений нет.
    readAll<VehicleRow>((from, to) =>
      db.from("vehicles").select("id, organization_id, status, make, model, vehicle_type, assigned_employee_id, fuel_type, tank_liters, adblue_tank_liters, battery_kwh, avg_fuel_consumption, avg_kwh_consumption, avg_adblue_consumption")
        .in("organization_id", companyIds).order("id").range(from, to),
    ),
    // Вся история статусов, а не окно: правилу A7 нужен ПОСЛЕДНИЙ статус до момента
    // заправки, и он может быть выставлен задолго до периода.
    readAll<StatusRow>((from, to) =>
      db.from("vehicle_status_events").select("vehicle_id, previous_status, new_status, created_at")
        .in("organization_id", companyIds).order("vehicle_id").order("created_at").order("id").range(from, to),
    ),
    // Нормы туров и километры вне тура — числа ожидаемого пробега (§ 5.7). Архивные туры
    // берём тоже: закрытый заказчиком тур не должен стирать историю находок (решение 51).
    // Туры живут в локациях; id тура уникален, поэтому одна карта норм на компанию.
    readAll<TourRow>((from, to) =>
      db.from("tours").select("id, km_norm").in("organization_id", companyIds).order("id").range(from, to),
    ),
    readAll<EmpRow>((from, to) =>
      db.from("employees").select("id, extra_km, is_flex").in("organization_id", companyIds).order("id").range(from, to),
    ),
    // Кто вёл машину в конкретный день: за полмесяца водитель у машины меняется, и туры
    // прежнего нельзя приписывать новому.
    readAll<AssignmentRow>((from, to) =>
      db.from("vehicle_assignments").select("vehicle_id, employee_id, assigned_at, released_at, start_known")
        .in("organization_id", companyIds).order("vehicle_id").order("assigned_at").order("id").range(from, to),
    ),
    // Норма км для курьера без тура — по строке на локацию (`tour_settings`), строк мало,
    // постраничность не нужна.
    db.from("tour_settings").select("organization_id, flex_km_norm").in("organization_id", companyIds),
    // Начало журнала карты — первая живая передача (A9, решение №601): заправка до неё —
    // спокойная строка «до начала журнала», а не красная находка.
    readAll<CardStartRow>((from, to) =>
      db.from("fuel_card_handovers").select("card_id, occurred_on")
        .in("organization_id", companyIds).is("voided_at", null)
        .order("card_id").order("occurred_on").order("id").range(from, to),
    ),
  ]);
  failed("transactions", txs.error);
  failed("stored", stored.error);
  failed("vehicles", vehicles.error);
  failed("status events", statusEvents.error);
  failed("tours", tours.error);
  failed("employees", employees.error);
  failed("assignments", assignments.error);
  failed("card handovers", cardStarts.error);
  // Сбой нормы не роняет проход, но и «нормы нет» не значит: K в этот прогон молчит
  // (`flexNormMap` → null), сохранённые находки K не трогаются. Таблицы ещё нет
  // (миграция 286 не применена) — нормы нет ни у кого, K считается как прежде.
  const flexNorms = flexNormMap(tourSettings);
  if (flexNorms === null) console.error("[fuel-audit] findings tour settings", tourSettings.error?.message ?? "no data");

  // Половины: заданные вызывающим либо все, где есть данные. Находки сохранённых половин
  // добавляем к полному проходу: половина, из которой выписку откатили, иначе осталась бы
  // навсегда со своими находками — заправок в ней уже нет, а строки есть.
  //
  // Точки одометра — третий источник половин, и без него полный проход слеп там, где
  // заправок ещё нет вовсе: правила P и N считаются по одометру и заправок не требуют.
  // Фирма начала с обхода, выписку не грузила — полный проход отвечал бы
  // «ноль записано» при живой опечатке в показании. Берём отрезок от первой живой точки
  // до последней по всем локациям компании.
  const odoSpan = scoped ? null : await odometerSpan(db, companyIds);
  // Полный проход — все половины, где есть данные, МИНУС исключённые месяцы (закрытые при
  // `skipClosed`, замороженные у рядового прохода). Фильтруется только список половин: строки
  // пишутся и помечаются ушедшими строго по нему, поэтому данные остальных месяцев не теряются.
  const fullPass = scoped ? null : passHalves([...new Set([
    ...halvesForDates([
      ...txs.data.map((r) => r.occurred_local),
      ...stored.data.map((r) => r.period_from),
    ]),
    ...(odoSpan ? halvesBetween(odoSpan.from, odoSpan.to) : []),
  ])].sort(), excluded, hintForPass, Boolean(opts.skipClosed));
  const halves = scoped ?? fullPass?.compute ?? [];
  const reopenCheck = fullPass ? fullPass.check : scopedCheck;
  const nothing = async (): Promise<RecomputeFindingsResult> => {
    await checkReopen(reopenCheck);
    return empty;
  };
  if (halves.length === 0) return nothing();
  const window = scopedWindow ?? contextWindow(halves, zone);
  if (!window) return nothing();
  const periods = halves.map((h) => periodForHalf(h, zone)).filter((p): p is RulePeriod => p !== null);
  if (periods.length === 0) return nothing();

  // «Сегодня» — в поясе фирмы: в ночь на шестнадцатое по UTC ещё пятнадцатое, и окно
  // решения 45 съехало бы вместе со всем правилом K (в ночь на первое — на месяц назад).
  const today = todayIn(zone);
  // K — за месяц: окно «предыдущий и текущий», месяц не закрыт (`kMonthsOf`). Журнал читан
  // выше; у полного прохода «включая закрытые» (`includeFrozen`) его нет — там считается всё.
  const kMonths = kMonthsOf(halves, today, closedMonthsOf(journal ?? []));

  // Дни плана — по месяцам K с запасом наружу (см. `kPlanWindow`); `null` — не читаем.
  const planWindow = kPlanWindow(kMonths, today);
  // Прошлый год — своё окно: запасная граница A11 (решение 53) отстоит от основного на
  // год, и точки одометра того периода в основное чтение не попадают никогда.
  const lastYearHalves = [...new Set(
    halves.map((h) => lastYearPeriodForHalf(h, zone)?.half).filter((h): h is string => Boolean(h)),
  )].sort();
  const lastYearWindow = contextWindow(lastYearHalves, zone);
  const noRows = <T,>() => Promise.resolve({ data: [] as T[], error: null });
  const locations = company.orgs.length > 0 ? company.orgs : [{ id: head, parent_id: null, federal_state: null, vacation_week: null, timezone: null }];

  // Вторая волна: то, что читается по окну половин.
  const [odometer, handovers, lastYearOdo, lastYearTx, planDaysByLocation] = await Promise.all([
    readAll<OdoRow>((from, to) =>
      db.from("vehicle_odometer_entries").select("vehicle_id, odometer, recorded_at, source")
        // Аннулированную точку одометра правила не видят так же, как аннулированную
        // заправку: фильтр здесь, у движка вход уже чистый (решения 12 и 15). По компании:
        // точки машины, переехавшей из другого депо, остаются в журнале прежней локации.
        .in("organization_id", companyIds).is("voided_at", null)
        .gte("recorded_at", window.fromAt).lt("recorded_at", window.toAt)
        .order("vehicle_id").order("recorded_at").order("id").range(from, to),
    ),
    // Акты — вся история до конца окна: акт выдачи задолго до периода возвращает машину
    // на ход (offRoadAt, решение владельца 08.12).
    readAll<HandoverRow>((from, to) =>
      db.from("vehicle_handovers").select("vehicle_id, submitted_at, from_employee_id, to_employee_id").in("organization_id", companyIds)
        .eq("status", "submitted").not("submitted_at", "is", null)
        .lt("submitted_at", window.toAt)
        .order("submitted_at").order("id").range(from, to),
    ),
    lastYearWindow
      ? readAll<OdoRow>((from, to) =>
          db.from("vehicle_odometer_entries").select("vehicle_id, odometer, recorded_at, source")
            .in("organization_id", companyIds).is("voided_at", null)
            .gte("recorded_at", lastYearWindow.fromAt).lt("recorded_at", lastYearWindow.toAt)
            .order("vehicle_id").order("recorded_at").order("id").range(from, to),
        )
      : noRows<OdoRow>(),
    lastYearWindow
      ? readAll<FuelTxRow>((from, to) =>
          db.from("fuel_transactions").select("vehicle_id, occurred_at, liters, product")
            .eq("organization_id", head).is("voided_at", null)
            .gte("occurred_local", `${lastYearWindow.from}T00:00`).lt("occurred_local", `${addDays(lastYearWindow.to, 1)}T00:00`)
            .order("occurred_at").order("id").range(from, to),
        )
      : noRows<FuelTxRow>(),
    // Доска планирования — у каждой локации своя (туры, Stammfahrer, замены): читаем по
    // каждой с её неделей и складываем. id тура и сотрудника уникальны по базе.
    planWindow
      ? Promise.all(locations.map((loc) =>
          loadPlanDays(db, loc.id, planWindow.from, planWindow.to, today, locationWeek(loc, company.head), zone)))
      : Promise.resolve([] as (PlanContext | null)[]),
  ]);
  failed("odometer", odometer.error);
  failed("handovers", handovers.error);
  failed("last year odometer", lastYearOdo.error);
  failed("last year transactions", lastYearTx.error);
  // Хоть одна локация не прочиталась — план неполон, K молчит (см. `loadPlanDays`).
  // Норма курьеров без тура не прочиталась — так же (F5).
  const planFailed = planDaysByLocation.some((p) => p === null) || flexNorms === null;
  const planContext = mergePlanContexts(planDaysByLocation.filter((p): p is PlanContext => p !== null));

  // Праздники — по земле локации машины; заправка без машины — по земле головной
  // (прогулка п. 7). Пустая карта законна: земля не задана — A5 молчит (решение 37).
  // Годы — половин прогона и окна плана: запас K у декабря заходит в январь.
  const years = [...new Set([
    ...halves.map((h) => Number(h.slice(0, 4))),
    ...(planWindow ? [Number(planWindow.from.slice(0, 4)), Number(planWindow.to.slice(0, 4))] : []),
  ])].filter(Number.isFinite);
  const byLocation = locationHolidays(locations, head, years);
  const holidays: ReadonlyMap<string, string> = byLocation.get(head) ?? new Map<string, string>();
  const vehicleHolidays = vehicleHolidayMaps(vehicles.data, byLocation, holidays);

  const settings = parseAuditSettings(settingsRow.data);
  const vehicleIds = vehicles.data.map((v) => v.id);

  // Заправки окна как топливные строки интервалов: интервал может начинаться до периода,
  // и заправка внутри него тоже. Все заправки фирмы лежат в голове (230), точки одометра
  // прочитаны по всем локациям — у каждой машины свои.
  const intervals = intervalsByVehicle(vehicleIds, odometer.data, txs.data);
  // Тот же расклад за прошлый год — только ради одного числа: «расход того же периода
  // год назад» (запасная граница A11, решение 53).
  const lastYearIntervals = intervalsByVehicle(vehicleIds, lastYearOdo.data, lastYearTx.data);

  const ruleVehicles: RuleVehicle[] = vehicles.data.map((v) => ({
    id: v.id,
    status: v.status,
    fuelType: v.fuel_type,
    tankLiters: toNumOrNull(v.tank_liters),
    adblueTankLiters: toNumOrNull(v.adblue_tank_liters),
    batteryKwh: toNumOrNull(v.battery_kwh),
    avgFuelConsumption: toNumOrNull(v.avg_fuel_consumption),
    avgKwhConsumption: toNumOrNull(v.avg_kwh_consumption),
    avgAdblueConsumption: toNumOrNull(v.avg_adblue_consumption),
    // Признаки группы сравнения (A11, § 5.5). Локация — организация машины (решение 46,
    // прогулка п. 8): машины разных депо в одну группу не попадают, ключи A11 прежние.
    make: v.make,
    model: v.model,
    vehicleType: v.vehicle_type,
    locationId: v.organization_id,
  }));

  // Дни плана машины (спек § 1–2): тур-день — машине, на которой его вели, плюс день по норме
  // для курьера без тура. Рабочие дни — по неделе локации машины, тем же `planDays`, что строит
  // доска плана: «рабочий день без плана» обязан значить одно и то же у доски и у правила.
  const tourNorms = new Map(tours.data.map((t) => [t.id, toNumOrNull(t.km_norm)]));
  const extraKm = new Map(employees.data.map((e) => [e.id, toNumOrNull(e.extra_km)]));
  // Виды A9 (решения №601, №602): начало журнала карты, первое закрепление водителя, FLEX.
  const a9Journal = buildA9Journal(
    cardStarts.data,
    assignments.data,
    employees.data.filter((e) => e.is_flex === true).map((e) => e.id),
  );
  const spansByVehicle = groupBy<AssignmentRow, string>(assignments.data, (r) => r.vehicle_id);
  const spans: Record<string, AssignmentSpan[]> = {};
  for (const v of vehicles.data) {
    spans[v.id] = (spansByVehicle[v.id] ?? []).map((a) => ({
      employeeId: a.employee_id,
      assignedAt: a.assigned_at,
      releasedAt: a.released_at,
      startKnown: a.start_known,
    }));
  }
  const workdaysByLocation = new Map<string, string[]>();
  if (planWindow) {
    for (const loc of locations) {
      workdaysByLocation.set(loc.id, planWorkdays(planWindow.from, planWindow.to, locationWeek(loc, company.head)));
    }
  }
  const vehicleLocation = new Map(vehicles.data.map((v) => [v.id, v.organization_id]));
  // Границы суток считаем ОДИН раз на день, а не на каждую машину: `localToUtcIso`
  // разбирает пояс через Intl, и полмесяца × парк — это тысячи разборов на ровном месте.
  // Дни — рабочие дни всех локаций, а не дни туров: у локации без туров иначе не было бы
  // ни одного дня для нормы.
  const dayBounds = new Map<string, { from: string; to: string }>();
  for (const day of [...new Set([...workdaysByLocation.values()].flat())].sort()) {
    dayBounds.set(day, { from: localToUtcIso(`${day}T00:00`, zone), to: localToUtcIso(`${addDays(day, 1)}T00:00`, zone) });
  }
  const events: Record<string, StatusEvent[]> = {};
  for (const [vehicleId, rows] of Object.entries(groupBy<StatusRow, string>(statusEvents.data, (r) => r.vehicle_id))) {
    events[vehicleId] = rows.map((r) => ({ createdAt: r.created_at, previousStatus: r.previous_status, newStatus: r.new_status }));
  }
  // `dashDays` — дни «—» курьера у машин без нормы FLEX: рабочие, но не в плане (№462).
  const { driverDays, dashDays, offRoadDays, absentDays } = planFailed
    ? {
        driverDays: {},
        dashDays: {} as Record<string, string[]>,
        offRoadDays: {} as Record<string, string[]>,
        absentDays: {} as Record<string, string[]>,
      }
    : buildPlanDays({
        vehicles: vehicles.data.map((v) => ({ id: v.id, organizationId: v.organization_id, status: v.status, assignedEmployeeId: v.assigned_employee_id })),
        spans,
        dayBounds,
        plan: planContext,
        tourNorms,
        extraKm,
        statusEvents: events,
        flexNorms: flexNorms ?? new Map<string, number | null>(),
        workdaysOf: (id) => workdaysByLocation.get(vehicleLocation.get(id) ?? ""),
        holidaysOf: (id) => vehicleHolidays[id] ?? holidays,
        tz: zone,
      });

  /**
   * Расход того же МЕСЯЦА прошлого года по продуктам — запасная граница A11 (A11 с 09.12
   * считается за месяц, №634). Окно прошлого года шире половин на `WINDOW_MARGIN_DAYS`,
   * так что весь месяц в нём есть.
   */
  const lastYearFor = (half: string): Record<string, Partial<Record<FuelProduct, number>>> => {
    const backHalf = lastYearPeriodForHalf(half, zone);
    const back = backHalf ? monthPeriodForHalf(backHalf.half, zone) : null;
    return back ? lastYearConsumption(vehicleIds, lastYearIntervals, back) : {};
  };
  const acts: RuleHandoverAct[] = handovers.data.map((h) => ({
    vehicleId: h.vehicle_id,
    submittedAt: h.submitted_at,
    fromEmployeeId: h.from_employee_id,
    toEmployeeId: h.to_employee_id,
  }));

  // Прогон по половинам. Машины, статусы, акты и интервалы у всех половин одни и те же —
  // меняются период и его заправки.
  const produced: Finding[] = [];
  for (const half of halves) {
    const period = periodForHalf(half, zone);
    if (!period) continue;
    const toRuleTransaction = (r: TxRow): RuleTransaction => ({
      txKey: r.tx_key,
      id: r.id,
      cardNumber: r.card_number_raw,
      cardId: r.card_id,
      employeeId: r.employee_id,
      vehicleId: r.vehicle_id,
      resolution: r.resolution,
      occurredAt: r.occurred_at,
      occurredLocal: r.occurred_local,
      liters: toNum(r.liters),
      product: r.product,
      priceId: r.price_id,
      docPriced: r.doc_statement_id != null,
    });
    // Строки половины и отдельно день разбега для A1. Окно чтения заправок шире
    // периода на `WINDOW_MARGIN_DAYS`, поэтому разбег уже прочитан — лишнего
    // запроса он не стоит.
    const split = splitHalfTransactions(txs.data, period, a1LookbackDays(settings.a1Hours));
    const transactions: RuleTransaction[] = split.transactions.map(toRuleTransaction);
    const lookbackTransactions: RuleTransaction[] = split.lookback.map(toRuleTransaction);
    produced.push(...runRules(
      {
        period,
        transactions,
        // Видит эти строки ТОЛЬКО A1 (см. `RuleContext.lookbackTransactions`).
        lookbackTransactions,
        vehicles: ruleVehicles,
        statusEvents: events,
        // Правило P: «пробег не вырос» считается только по суткам у водителя (№501).
        assignmentSpans: spans,
        handovers: acts,
        holidays,
        vehicleHolidays,
        intervals,
        // A11 — за весь месяц половины (№634): обе половины выдают одну находку.
        monthPeriod: monthPeriodForHalf(half, zone) ?? undefined,
        lastYearConsumption: lastYearFor(half),
        tz: zone,
        a9Journal,
      },
      settings,
    ));
  }

  // K — пробег к норме за месяц (`month-km.ts`): один расчёт на месяц окна, какую бы его
  // половину ни тронул прогон. Показания — те же точки одометра, что у интервалов расхода,
  // но сам расход этот блок не читает и не меняет.
  const kAnswered = new Set<string>();
  const kUnsupported = new Set<string>();
  if (kMonths.length > 0 && !planFailed) {
    const kFrom = addDays(monthBounds(kMonths[0]).from, -KM_EDGE_DAYS - 1);
    const kTo = addDays(monthBounds(kMonths[kMonths.length - 1]).to, KM_EDGE_DAYS + 2);
    const readingsByVehicle: Record<string, KmReading[]> = {};
    for (const p of odometer.data) {
      // Грубый отсев по UTC-дате с запасом в сутки — пояс разбираем только у нужных точек.
      const utcDay = p.recorded_at.slice(0, 10);
      if (utcDay < kFrom || utcDay > kTo) continue;
      (readingsByVehicle[p.vehicle_id] ??= []).push({ day: dateIn(p.recorded_at, zone), odometer: toNum(p.odometer), source: p.source });
    }
    // P другой половины месяца берётся из сохранённых находок — см. `monthKmPass`.
    const pass = monthKmPass({
      months: kMonths,
      computedHalves: new Set(halves),
      produced,
      stored: stored.data,
      vehicleIds: vehicles.data.map((v) => v.id),
      readings: readingsByVehicle,
      driverDays,
      holidaysOf: (id) => vehicleHolidays[id] ?? holidays,
      tolerancePercent: settings.kmTolerancePercent,
      halfOf: halfKeyFor,
      workdaysOf: (id) => workdaysByLocation.get(vehicleLocation.get(id) ?? ""),
      dashDaysOf: (id) => dashDays[id] ?? [],
      offRoadDaysOf: (id) => offRoadDays[id] ?? [],
      absentDaysOf: (id) => absentDays[id] ?? [],
    });
    produced.push(...pass.findings);
    for (const key of pass.answered) kAnswered.add(key);
    for (const key of pass.unsupported) kUnsupported.add(key);
  }

  // Находки пишутся только в голову — туда же, где их читает экран аудита любой локации.
  const allRows = dedupeFindings(produced).map((f) => findingRow(head, f, new Date().toISOString()));

  // Снимок решения (§ 3.6). Upsert перезаписывает details целиком, поэтому след погашенного
  // решения (prev_*) переносим в строку для открытой находки, пока человек не решил заново;
  // у решённой находки details остаются чистыми от rules — след сбрасывается сам.
  const storedByKey = new Map(stored.data.map((r) => [r.dedupe_key, r]));
  // Закрытый месяц: ключ находки AdBlue другому продукту не отдаём (12.11). Такие строки не
  // пишутся, решения под ними не гаснут, «вернулась» и «ушла» к ним не применяются.
  const closedNow = closedMonthsOf(fullJournal ?? []);
  const held = keysHeldInClosedMonths(allRows, storedByKey, closedNow);
  // A11 закрытого месяца — как было до перехода на месяц (№634): новую строку не пишем,
  // если под этим ключом ещё ничего не лежит (см. `isA11KeyOfClosedMonth`).
  for (const r of allRows) {
    if (isA11KeyOfClosedMonth(r.dedupe_key, closedNow) && !storedByKey.has(r.dedupe_key)) held.add(r.dedupe_key);
  }
  const rows = allRows.filter((r) => !held.has(r.dedupe_key));
  // Смена продукта гасит решение только в незакрытых месяцах (`planVerdictLapses`, 12.11).
  const closedKeys = new Set(rows.filter((r) => r.period_from && closedNow.has(r.period_from.slice(0, 7))).map((r) => r.dedupe_key));
  const plan = planVerdictLapses(rows, storedByKey, closedKeys);
  for (const row of rows) {
    const c = plan.carry.get(row.dedupe_key);
    if (c) row.details = { ...row.details, ...c };
  }
  const lapsed = plan.lapses;
  let written = 0;
  let failedRows = 0;
  for (const part of chunk(rows, WRITE_CHUNK)) {
    try {
      const { data, error } = await db.from("fuel_audit_findings")
        .upsert(part, { onConflict: "organization_id,dedupe_key" })
        .select("id");
      if (error) throw error;
      written += data?.length ?? 0;
      // Пачка прошла не целиком — остальные строки молча не записаны.
      if ((data?.length ?? 0) < part.length) failedRows += part.length - (data?.length ?? 0);
    } catch (e) {
      console.error("[fuel-audit] findings upsert", e);
      failedRows += part.length;
    }
  }

  // Решение погасло: находка снова «открыта». Примечание (`note`) не трогаем. UPDATE —
  // compare-and-set по прочитанным status/status_at: решение, вынесенное человеком между
  // чтением и записью, не переоткрываем. Ноль строк = «изменилось», не сбой: следующий
  // пересчёт оценит находку заново; сбоем считается только ошибка.
  const lapseAt = new Date().toISOString();
  for (const l of lapsed) {
    try {
      const q = db.from("fuel_audit_findings")
        .update({ status: "open", status_by: null, status_at: lapseAt, details: l.details })
        .eq("id", l.id).eq("organization_id", head).eq("status", l.expectedStatus);
      const { error } = await (l.expectedStatusAt === null ? q.is("status_at", null) : q.eq("status_at", l.expectedStatusAt)).select("id");
      if (error) throw error;
    } catch (e) {
      console.error("[fuel-audit] findings verdict lapse", e);
      failedRows += 1;
    }
  }

  // Ушедшая мягкая находка вернулась: для месяца она «появилась сейчас» (`idsBackFromGone`).
  // Только после удачного upsert'а — он и снял пометку «ушла»; отказ — в счёт сбоев.
  const backIds = idsBackFromGone(rows, storedByKey);
  for (const part of chunk(backIds, KEYS_PER_QUERY)) {
    try {
      const { error } = await db.from("fuel_audit_findings").update({ status_by: null, status_at: lapseAt })
        .eq("organization_id", head).in("id", part).eq("status", "open").eq("resolved_gone", false).select("id");
      if (error) throw error;
    } catch (e) {
      console.error("[fuel-audit] findings back from gone", e);
      failedRows += part.length;
    }
  }

  // Правило больше не срабатывает — находка НЕ удаляется (права delete нет вовсе):
  // «мы это смотрели и это ушло» тоже результат проверки. Сохранённые находки и новые —
  // обе стороны в голове и по всем машинам компании, поэтому «ушло» значит именно «ушло»,
  // а не «эту машину считала другая локация».
  // Удержанные ключи — «выданы» (`allRows`): помечать их ушедшими нельзя так же, как переписывать.
  const goneKeys = keysToMarkGone(stored.data, new Set(allRows.map((r) => r.dedupe_key)), new Set(halves), kAnswered, kUnsupported)
    // Половинные A11 закрытого месяца остаются как проверены (№634).
    .filter((key) => !isA11KeyOfClosedMonth(key, closedNow));
  let gone = 0;
  for (const part of chunk(goneKeys, KEYS_PER_QUERY)) {
    try {
      const { data, error } = await db.from("fuel_audit_findings").update({ resolved_gone: true })
        .eq("organization_id", head).in("dedupe_key", part).eq("resolved_gone", false).select("id");
      if (error) throw error;
      gone += data?.length ?? 0;
    } catch (e) {
      console.error("[fuel-audit] findings resolved_gone", e);
      failedRows += part.length;
    }
  }

  // Закрытый месяц с хвостами открывается снова (§ 3.7) — см. `checkReopen` выше. Находки
  // уже записаны. При `skipClosed` список проверки пуст: такой проход закрытое не открывает.
  await checkReopen(reopenCheck);

  return { written, gone, failed: failedRows, halves };
}

/**
 * Пересчёт после действия, которое человек уже совершил. «Выстрелил и забыл»: находки
 * производные, их отставание не повод отменять загруженную выписку или сохранённую цену —
 * провал уходит в лог, а догоняет следующий проход по тем же половинам либо полный пересчёт
 * (`recomputeAuditNow` — «Повторить» у предупреждения о неполном пересчёте; закрытые месяцы —
 * только платформенный `recomputeAuditIncludingClosed`). Кнопки «Пересчитать» в разделе нет. Звать ПОСЛЕ пересчёта
 * привязки (`recomputeTransactions`): правила читают уже пересчитанные колонки строки.
 *
 * `orgId` — любая локация компании: проход один на компанию (230), поэтому рассылки
 * «пересчитать соседей» больше нет — соседи считаются в том же проходе.
 */
export async function recomputeFindingsQuietly(
  orgId: string,
  tz: string,
  /** Откуда позвали — попадает в лог: «[fuel-prices] fuel findings…». */
  where: string,
  opts: Omit<RecomputeFindingsOpts, "includeFrozen"> = {},
): Promise<void> {
  try {
    const result = await recomputeFindings(orgId, tz, { halves: opts.halves, reopenHint: opts.reopenHint, skipClosed: opts.skipClosed });
    if (result.failed > 0) console.error(`[${where}] fuel findings: failed rows`, result.failed);
  } catch (e) {
    console.error(`[${where}] fuel findings:`, e);
  }
}

