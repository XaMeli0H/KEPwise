// src/lib/fuel-audit/month-km.ts — пробег машины за месяц против нормы (правило K).
//
// С 12.10 (решение владельца: «прикинуть, ювелирной точности не надо», дополнение к
// шагу 4 аудита месяца) K считается за КАЛЕНДАРНЫЙ МЕСЯЦ, а не за половину счёта.
// Прежний расчёт требовал показаний одометра на границе половины (15–16-е число) и
// на практике молчал. Здесь факт и норма берутся ЗА ОДИН И ТОТ ЖЕ ОТРЕЗОК:
//
//   факт  — разница двух НАСТОЯЩИХ показаний: первого и последнего за месяц. Показание
//           может стоять и снаружи, до 7 дней за границей месяца (обход 1-го числа
//           закрывает прошлый месяц); между ними — не меньше 14 дней. Внутрь месяца
//           ограничения нет: показания 3-го и 24-го дают расчёт за 3–24-е;
//   норма — `expectedKm` по дням плана МЕЖДУ этими двумя показаниями (оба дня
//           включены — ошибка в пользу водителя).
//
// Пропорций по времени нет: число «проехал 1 240 км» всегда можно проверить двумя
// показаниями и их датами — они лежат в `details` находки. Расчёт РАСХОДА топлива
// (интервалы, правила N, P, A11) этот файл не трогает и не читает.
//
// Правило смотрит вверх, поэтому сомнение решается МОЛЧАНИЕМ, и у молчания есть
// причина (`MonthKmSilence`): «не посчитано» не должно выглядеть как «в норме».
// Без I/O: показания, дни плана и праздники приносит пересчёт.
import { isUsableReading } from "@/lib/fuel/calc";
import { expectedKm, packDriverShares, type DriverDay, type ExpectedKm } from "./expected-km";
import { addDays, daysInMonth } from "./period";
import type { Finding } from "./rules";

/** На сколько дней показание может отстоять от границы месяца наружу. */
export const KM_EDGE_DAYS = 7;
/** Короче этого отрезка между показаниями сравнивать нечего: один выезд решал бы всё. */
export const KM_MIN_SPAN_DAYS = 14;
/**
 * Во сколько раз факт должен превысить план, чтобы вопрос был уже не к водителю, а к самим
 * показаниям (прод, октябрь 2026: шесть машин с «пробегом» 10–20 тыс. км за месяц — стартовое
 * показание взяли из акта передачи, куда пробег вписали на глаз, круглым числом).
 */
export const KM_READINGS_FACTOR = 2;

/**
 * Показание одометра: дата в поясе фирмы и число. По времени, без аннулированных.
 * `source` — откуда оно (`vehicle_odometer_entries.source`): расчёту не нужен, его читает
 * человек на карточке находки — «акт передачи: 227 000 км» объясняет больше, чем число.
 */
export type KmReading = { day: string; odometer: number; source?: string };

/**
 * Что сказать, когда факт выше плана с допуском (11.11, письмо аудитора и разбор октября):
 *   over      — перепробег: план покрывает отрезок, факт выше;
 *   plan_gaps — план неполный: на отрезке есть рабочие дни без плана у этой машины
 *               (машине не приписан ни тур, ни день по норме без тура), и разница
 *               объясняется ими. Одометр эти дни считает, план — нет;
 *   readings  — проверь показания: факт вдвое и больше плана. Столько сверх плана фургон
 *               за месяц не наездит, зато столько даёт неверное показание.
 * Все три — находки с решением: молчать нельзя (перепробег на машине без плана закрылся бы
 * без решения), обвинять рано.
 */
export type KmKind = "over" | "plan_gaps" | "readings";

/**
 * Почему K по машине молчит:
 *   no_readings  — в месяце (±7 дней) нет двух показаний;
 *   short_span   — между показаниями меньше 14 дней;
 *   bad_odometer — показание меньше предыдущего либо по машине есть находка «мусор
 *                  в одометре» (P): сначала чинят одометр;
 *   no_plan      — на отрезке машина по плану не ездила (или норму сложить не из чего);
 *   norm_gaps    — на отрезке есть дни без нормы тура или без километров водителя:
 *                  факт их включает, норма нет — сравнение стало бы обвинением;
 *   no_flex_norm — на отрезке есть дни «—» курьера, а нормы FLEX у локации нет:
 *                  курьер работал, но плана на эти дни нет — ни «перепробег», ни
 *                  «план неполный» не правда (решения владельца №462, №464 от 06.12.2026).
 *                  Остаётся только грубая ошибка показаний (×2, №465).
 */
export type MonthKmSilence = "no_readings" | "short_span" | "bad_odometer" | "no_plan" | "norm_gaps" | "no_flex_norm";

export type MonthKmRow =
  | { vehicleId: string; outcome: "silent"; reason: MonthKmSilence }
  | {
      vehicleId: string;
      outcome: "over" | "within";
      /** Факт: разница показаний, км. */
      km: number;
      expected: ExpectedKm;
      /** Норма с допуском, км. */
      limit: number;
      /** Дни первого и последнего показания — отрезок, за который считали. */
      fromDay: string;
      toDay: string;
      /** Сами показания, км: число в находке проверяется по журналу пробега. */
      fromKm: number;
      toKm: number;
      /** Источники показаний, если известны. */
      fromSource?: string;
      toSource?: string;
      /** Рабочих дней локации машины на отрезке (без праздников); `null` — календарь не подан. */
      workdays: number | null;
      /**
       * Рабочие дни отрезка без единого дня плана, по порядку: карточка называет их и
       * отмечает на полоске дней (решение №627). Пусто — непокрытых дней нет или календарь не подан.
       */
      gapDays: string[];
      /**
       * Рабочие дни отрезка без плана, когда машина стояла в ремонте или вне эксплуатации
       * (№641): в `gapDays` их нет, карточка называет их отдельно. Счёт рабочих дней и вид
       * находки они не меняют.
       */
      repairDays: string[];
      /**
       * Выходные отрезка без плана: нерабочие дни недели локации машины (суббота у одних
       * рабочая, у других нет) и праздники. Календарь карточки красит их серым (10.12).
       * Пусто — календарь не подан.
       */
      offDays: string[];
      /** Вид находки; у исхода «в норме» не читается. */
      kind: KmKind;
    };

const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;

/** «2026-09» → первый и последний день месяца. */
export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  return { from: `${month}-01`, to: `${month}-${String(daysInMonth(y, m)).padStart(2, "0")}` };
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/**
 * Два показания, между которыми лежит месяц: последнее не позже 1-го числа (но не
 * раньше чем за 7 дней до него), иначе первое в месяце; первое не раньше последнего
 * дня (но не позже чем через 7 дней), иначе последнее в месяце. Края, где пробег не
 * менялся (машина стояла), отрезаются: отрезок — от последнего из равных показаний.
 */
export function monthReadings(
  readings: readonly KmReading[],
  month: string,
): { first: KmReading; last: KmReading } | MonthKmSilence {
  const { from, to } = monthBounds(month);
  const lo = addDays(from, -KM_EDGE_DAYS);
  const hi = addDays(to, KM_EDGE_DAYS);
  const pool = readings.filter((r) => isUsableReading(r.odometer) && r.day >= lo && r.day <= hi);
  if (pool.length < 2) return "no_readings";
  let firstAt = 0;
  for (let i = 0; i < pool.length; i++) if (pool[i].day <= from) firstAt = i;
  let lastAt = pool.length - 1;
  for (let i = pool.length - 1; i >= 0; i--) if (pool[i].day >= to) lastAt = i;
  if (lastAt <= firstAt) return "no_readings";
  if (daysBetween(pool[firstAt].day, pool[lastAt].day) < KM_MIN_SPAN_DAYS) return "short_span";
  for (let i = firstAt + 1; i <= lastAt; i++) {
    if (pool[i].odometer < pool[i - 1].odometer) return "bad_odometer";
  }
  // Машина стояла на краю отрезка — показания не менялись (акт возврата 29.10 и акт выдачи
  // 04.11 с тем же пробегом, KW BL 76, решение владельца 09.12): эти дни доказанно без
  // километров, и план за них не нужен. Отрезок начинается с последнего такого показания и
  // кончается первым. Слишком короткий после этого отрезок — считаем по прежним краям.
  let from_ = firstAt;
  while (from_ + 1 < lastAt && pool[from_ + 1].odometer === pool[from_].odometer) from_++;
  let to_ = lastAt;
  while (to_ - 1 > from_ && pool[to_ - 1].odometer === pool[to_].odometer) to_--;
  if (daysBetween(pool[from_].day, pool[to_].day) >= KM_MIN_SPAN_DAYS) {
    firstAt = from_;
    lastAt = to_;
  }
  return { first: pool[firstAt], last: pool[lastAt] };
}

/**
 * Исход месяца по одной машине. `broken` — по машине есть живая находка P в этом
 * месяце (опечатка ВВЕРХ даёт положительный «пробег» и здесь не видна).
 */
export function monthKm(p: {
  vehicleId: string;
  month: string;
  readings: readonly KmReading[];
  driverDays: readonly DriverDay[];
  holidays: ReadonlyMap<string, string>;
  tolerancePercent: number;
  broken?: boolean;
  /**
   * Рабочие дни локации машины (`planDays` с её неделей) — все, что попали в окно плана.
   * Не поданы — «непокрытых дней» нет, и находка, как раньше, только «перепробег».
   */
  workdays?: readonly string[];
  /** Дни «—» курьера у машины, чья локация нормы FLEX не задала (`buildPlanDays`). */
  dashDays?: readonly string[];
  /** Дни машины в ремонте или вне эксплуатации (`buildPlanDays`). */
  offRoadDays?: readonly string[];
  /**
   * Рабочие дни, когда водитель машины в отпуске или на больничном и плана на ней нет
   * (`buildPlanDays`). Решение владельца №649: такой день — как выходной: серый в
   * календаре, в рабочие дни и в «план неполный» не идёт.
   */
  absentDays?: readonly string[];
}): MonthKmRow {
  const silent = (reason: MonthKmSilence): MonthKmRow => ({ vehicleId: p.vehicleId, outcome: "silent", reason });
  if (p.broken) return silent("bad_odometer");
  const span = monthReadings(p.readings, p.month);
  if (typeof span === "string") return silent(span);
  const fromDay = span.first.day;
  const toDay = span.last.day;
  const days = p.driverDays.filter((d) => d.day >= fromDay && d.day <= toDay);
  if (days.length === 0) return silent("no_plan");
  const expected = expectedKm(days, p.holidays);
  if (!expected || expected.km <= 0) return silent(expected === null && days.length > 0 ? "norm_gaps" : "no_plan");
  if (expected.skipped > 0) return silent("norm_gaps");
  const km = span.last.odometer - span.first.odometer;
  const tolerance = 1 + p.tolerancePercent / 100;
  const limit = expected.km * tolerance;
  // Строгое «>» с округлением до сотых: пробег РОВНО по границе — не находка.
  const outcome = round(km - limit, 2) > 0 ? "over" : "within";
  // Рабочие дни отрезка без плана. Праздник рабочим днём не считается — как и в норме.
  // Не меньше дней плана: тур водителя может лежать на доске ДРУГОЙ локации с рабочей
  // субботой, а календарь здесь — локации машины. Иначе карточка писала бы «план на 23
  // из 22 рабочих дней» (стыки 11.11, п. 2).
  const planned = new Set(days.map((d) => d.day));
  // Водитель в отпуске или на больничном, а на машине никого — день не рабочий (№649).
  const absent = new Set((p.absentDays ?? []).filter((d) => !planned.has(d)));
  const workdays = p.workdays
    ? Math.max(
        [...new Set(p.workdays)].filter((d) => d >= fromDay && d <= toDay && !p.holidays.has(d) && !absent.has(d)).length,
        expected.days,
      )
    : null;
  const uncovered = workdays === null ? 0 : Math.max(0, workdays - expected.days);
  const unplanned = p.workdays
    ? [...new Set(p.workdays)]
        .filter((d) => d >= fromDay && d <= toDay && !p.holidays.has(d) && !planned.has(d) && !absent.has(d))
        .sort()
    : [];
  // Машина в ремонте — плана и не должно быть: такие дни не «дыра в плане» (№641).
  const offRoad = new Set(p.offRoadDays ?? []);
  const gapDays = unplanned.filter((d) => !offRoad.has(d));
  const repairDays = unplanned.filter((d) => offRoad.has(d));
  // Выходные отрезка — по неделе локации и праздникам; нерабочий день недели с планом
  // (вышел в субботу) — не выходной.
  const offDays: string[] = [];
  if (p.workdays) {
    const work = new Set(p.workdays);
    for (let d = fromDay; d <= toDay; d = addDays(d, 1)) {
      // Праздник — выходной всегда: план в него норма тоже не считает.
      if (p.holidays.has(d) || absent.has(d) || (!work.has(d) && !planned.has(d))) offDays.push(d);
    }
  }
  // «Щедрый» план: непокрытые дни достроены средним плановым днём ЭТОЙ машины. Он решает
  // только, какими словами сказать о разнице, — в находку идёт настоящий план.
  const generous = uncovered > 0 ? (expected.km / expected.days) * (expected.days + uncovered) : expected.km;
  // Дни «—» без нормы FLEX на отрезке: курьер работал, а плана на них нет. Говорим
  // только о грубой ошибке показаний, иначе молчим (№462, №464, №465).
  const dash = (p.dashDays ?? []).filter((d) => d >= fromDay && d <= toDay && !p.holidays.has(d)).length;
  if (workdays !== null && dash > 0 && km < KM_READINGS_FACTOR * generous) return silent("no_flex_norm");
  const kind: KmKind =
    workdays !== null && dash > 0 ? "readings"
      : uncovered > 0 && round(km - generous * tolerance, 2) <= 0 ? "plan_gaps"
      : km >= KM_READINGS_FACTOR * generous ? "readings"
      : "over";
  return {
    vehicleId: p.vehicleId, outcome, km, expected, limit, fromDay, toDay,
    fromKm: span.first.odometer, toKm: span.last.odometer,
    ...(span.first.source ? { fromSource: span.first.source } : {}),
    ...(span.last.source ? { toSource: span.last.source } : {}),
    workdays, gapDays, repairDays, offDays, kind,
  };
}

/** Ключ находки K месяца. Прежние ключи кончались половиной: «…:2026-09-H2». */
export function monthKmKey(vehicleId: string, month: string): string {
  return `K:veh:${vehicleId}:${month}`;
}

/** Машина и месяц из ключа K любого вида (месячного и прежнего половинного). */
export function parseKmKey(key: string): { vehicleId: string; month: string } | null {
  const m = /^K:veh:(.+):(\d{4}-\d{2})(-H[12])?$/.exec(key);
  return m ? { vehicleId: m[1], month: m[2] } : null;
}

/** Сохранённая находка глазами прохода K. */
export type StoredKmRow = { dedupe_key: string; period_from: string | null; resolved_gone: boolean };

/**
 * Проход K по месяцам окна — то, что пересчёт делает после цикла по половинам. Чистая
 * функция: показания уже разложены по машинам и приведены к датам пояса фирмы.
 *
 * `broken` — машины с «мусором в одометре» (P) в этом месяце. P считается по половинам:
 * у половины из прогона (`computedHalves`) верим находкам ЭТОГО прогона (`produced`), у
 * другой — сохранённой живой находке; ушедшая (`resolved_gone`) не в счёт.
 *
 * `answered` — пары «месяц|машина», по которым расчёт ДАЛ ответ (выше нормы или в норме):
 * у них `keysToMarkGone` гасит невыданные находки K, и месячные, и прежние половинные.
 *
 * `unsupported` — пары, где у расчёта ПРОПАЛА ОПОРА: в месяце больше нет двух показаний
 * либо отрезок стал короче 14 дней. Так кончается исправление опечатки: человек
 * аннулировал показание, из которого родилась находка, а новое пишется сегодняшним днём и
 * в прошлый месяц уже не попадёт. Месячная находка этого же расчёта тогда гаснет — иначе
 * она висела бы с километрами аннулированного показания и держала «осталось N» (/qa
 * 12.10). Так же гаснет и при `no_flex_norm`: дни «—» без нормы FLEX — рабочие, прежняя
 * «план неполный» по ним стала неправдой (№462). Другие причины молчания (`bad_odometer`,
 * `no_plan`, `norm_gaps`) её не гасят:
 * одометр чинят, план мог не прочитаться, норма — пробел настройки. Прежние половинные
 * находки по `unsupported` не гаснут никогда — о чужом расчёте молчание ничего не говорит.
 * Это касается и `no_flex_norm`: машина без нормы FLEX с днями «—», которая раньше была
 * «в норме» (`answered`) и гасила свою прежнюю половинную находку K, теперь молчит — такая
 * половинная находка остаётся. Половинные ключи заменены месячными 12.10, в окне двух
 * месяцев их нет; оставить так — решение владельца №471 от 06.12.2026.
 */
export function monthKmPass(p: {
  months: readonly string[];
  computedHalves: ReadonlySet<string>;
  produced: readonly Pick<Finding, "rule" | "vehicleId" | "periodFrom">[];
  stored: readonly StoredKmRow[];
  vehicleIds: readonly string[];
  readings: Readonly<Record<string, readonly KmReading[]>>;
  driverDays: Readonly<Record<string, readonly DriverDay[]>>;
  holidaysOf: (vehicleId: string) => ReadonlyMap<string, string>;
  tolerancePercent: number;
  /** Половина счёта даты — `halfKeyFor` из rules.ts (параметром: без цикла импортов). */
  halfOf: (date: string) => string;
  /** Рабочие дни локации машины в окне плана; нет — находка только «перепробег». */
  workdaysOf?: (vehicleId: string) => readonly string[] | undefined;
  /** Дни «—» курьера у машин без нормы FLEX (`buildPlanDays().dashDays`). */
  dashDaysOf?: (vehicleId: string) => readonly string[];
  /** Дни машины в ремонте или вне эксплуатации (№641). */
  offRoadDaysOf?: (vehicleId: string) => readonly string[];
  /** Дни отпуска и больничного водителя машины без плана на ней (№649). */
  absentDaysOf?: (vehicleId: string) => readonly string[];
}): { findings: Finding[]; answered: Set<string>; unsupported: Set<string>; rows: Map<string, MonthKmRow[]> } {
  const findings: Finding[] = [];
  const answered = new Set<string>();
  const unsupported = new Set<string>();
  const rows = new Map<string, MonthKmRow[]>();
  for (const month of p.months) {
    const broken = new Set<string>();
    for (const f of p.produced) {
      if (f.rule === "P" && f.vehicleId && f.periodFrom?.slice(0, 7) === month) broken.add(f.vehicleId);
    }
    for (const row of p.stored) {
      if (row.resolved_gone || !row.period_from || row.period_from.slice(0, 7) !== month) continue;
      const m = /^P:veh:(.+):\d{4}-\d{2}-H[12]$/.exec(row.dedupe_key);
      if (m && !p.computedHalves.has(p.halfOf(row.period_from))) broken.add(m[1]);
    }
    const monthRows: MonthKmRow[] = [];
    for (const vehicleId of p.vehicleIds) {
      const row = monthKm({
        vehicleId,
        month,
        readings: p.readings[vehicleId] ?? [],
        driverDays: p.driverDays[vehicleId] ?? [],
        holidays: p.holidaysOf(vehicleId),
        tolerancePercent: p.tolerancePercent,
        broken: broken.has(vehicleId),
        workdays: p.workdaysOf?.(vehicleId),
        dashDays: p.dashDaysOf?.(vehicleId),
        offRoadDays: p.offRoadDaysOf?.(vehicleId),
        absentDays: p.absentDaysOf?.(vehicleId),
      });
      monthRows.push(row);
      if (row.outcome === "silent") {
        if (row.reason === "no_readings" || row.reason === "short_span" || row.reason === "no_flex_norm") unsupported.add(`${month}|${vehicleId}`);
        continue;
      }
      answered.add(`${month}|${vehicleId}`);
      if (row.outcome === "over") findings.push(monthKmFinding(row, month, p.tolerancePercent));
    }
    rows.set(month, monthRows);
  }
  return { findings, answered, unsupported, rows };
}

/** Находка по строке «выше нормы»; период находки — календарный месяц. */
export function monthKmFinding(row: Extract<MonthKmRow, { outcome: "over" | "within" }>, month: string, tolerancePercent: number): Finding {
  const { from, to } = monthBounds(month);
  return {
    rule: "K",
    severity: "soft",
    subjectKind: "vehicle_period",
    vehicleId: row.vehicleId,
    periodFrom: from,
    periodTo: to,
    details: {
      km: round(row.km),
      expectedKm: round(row.expected.km),
      percent: Math.round((row.km / row.expected.km - 1) * 100),
      tolerancePercent,
      limit: round(row.limit),
      days: row.expected.days,
      skipped: row.expected.skipped,
      holidays: row.expected.holidays,
      drivers: row.expected.byDriver.length,
      // «emp:дни:км» — имён в находке нет намеренно (`packDriverShares`).
      byDriver: packDriverShares(row.expected.byDriver),
      // Дни по норме без тура (286): только когда они были; у старых находок полей нет.
      ...(row.expected.flexDays > 0 ? { flexDays: row.expected.flexDays, flexNorm: row.expected.flexNorm ?? 0 } : {}),
      // Между какими показаниями считали: число проверяется глазами по журналу пробега.
      fromDay: row.fromDay,
      toDay: row.toDay,
      fromKm: round(row.fromKm),
      toKm: round(row.toKm),
      // Откуда показания и сколько на отрезке рабочих дней: карточка объясняет себя сама.
      ...(row.fromSource ? { fromSource: row.fromSource } : {}),
      ...(row.toSource ? { toSource: row.toSource } : {}),
      ...(row.workdays !== null ? { workdays: row.workdays } : {}),
      // Какие именно рабочие дни без плана (№627): у находок до 09.12 поля нет.
      // Строкой через запятую: детали находки — плоские числа и строки.
      ...(row.gapDays.length > 0 ? { gapDays: row.gapDays.join(",") } : {}),
      // Дни ремонта без плана (№641): у находок до 10.12 поля нет.
      ...(row.repairDays.length > 0 ? { repairDays: row.repairDays.join(",") } : {}),
      // Выходные отрезка (10.12): у находок до этого дня поля нет — экран берёт сб и вс.
      ...(row.workdays !== null ? { offDays: row.offDays.join(",") } : {}),
      // Вид находки — в `reason`, как «бак не задан» у A2: название и фразу выбирает экран.
      ...(row.kind !== "over" ? { reason: row.kind } : {}),
    },
    // Ключ один на все три вида: вид — это слова о тех же числах, и решение человека
    // при смене вида остаётся (гаснет оно, как и раньше, когда выросли километры).
    dedupeKey: monthKmKey(row.vehicleId, month),
  };
}
