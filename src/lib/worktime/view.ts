// src/lib/worktime/view.ts — сборка вида месяца из ответа worktime_month /
// worktime_employee_month (миграция 233), ставок минималки и календаря.
// Чистый модуль, без I/O: загрузку делает load-server.ts, здесь только расчёт.
//
// Что добавляется к проверкам checks.ts (§ 6.3 спека):
//   • M-MILO — деньги не проходят минималку (вердикт fail или ставка ниже минималки);
//   • M-MINIJOB — заработок минджобера выше границы: брутто, иначе оклад, иначе часы ×
//     своя ставка, иначе часы × минималка;
//   • M-PAYDATE — дата выплаты (сотрудника, иначе фирмы) позже последнего банковского
//     дня следующего месяца;
//   • M-TYPE — не находка в строке, а один счётчик над таблицей (`unknownTypeCount`).
//
// К сохранённым дням добавляются виртуальные K / U / UU / F из KEPwise (virtual.ts, § 3.2).
import { monthBounds, shiftMonth, type MonthDay } from "@/lib/fleet-usage/calendar";
import { publicHolidays } from "@/lib/scheduling/holidays";
import { addDays } from "@/lib/tourenplanung/week";
import type { FederalState, VacationWeek } from "@/types/database";
import { avgFinding, dayFindings, type Finding, type KepwiseAbsence } from "./checks";
import { lastBankDayOfNextMonth, werktage } from "./law";
import { absenceMinutes, dailyContractMinutes, type DayCode, type DayRecord } from "./model";
import { minijobFinding, money, type MoneyResult } from "./money";
import { payTermFor, rateFor, type PayTerm, type WageRate } from "./rates";
import { virtualDays } from "./virtual";

// ── Ответ базы (ключи — как в worktime_payload, миграция 233) ─────────────────

export interface PayloadEmployee {
  id: string;
  full_name: string;
  employee_code: string | null;
  employment_type: string;
  weekly_hours: number | null;
  /** coalesce(internship_started_on, employed_since) */
  start: string | null;
  /** coalesce(employed_until, archived_at в поясе фирмы) */
  end: string | null;
  tracking: boolean;
  tracking_reason: string | null;
  /** Когда сотрудник ушёл в архив (timestamptz); null — не в архиве. */
  archived_at: string | null;
  added_manually: boolean;
}

export interface PayloadDay {
  employee_id: string;
  work_date: string;
  /** Отработанные минуты дня; null — только код. */
  minutes: number | null;
  /** У провайдера `K` приходит как `X`. */
  code: DayCode | null;
  absent_minutes: number | null;
  source: "manual" | "template";
  confirmed: boolean;
  edited: boolean;
}

export interface PayloadEmployeeMonth {
  employee_id: string;
  month: string;
  /** null у провайдера (маска) или не внесено. */
  gross_cents: number | null;
  paid_on: string | null;
  note: string | null;
  added_manually: boolean;
}

export interface PayloadAbsence {
  employee_id: string;
  starts_on: string;
  /** null — больничный без конца (виртуальная K — только в день начала). */
  ends_on: string | null;
  /** У провайдера больничный приходит как "hidden". */
  kind: KepwiseAbsence;
}

export interface PayloadHistory {
  employee_id: string;
  /** 1-е число месяца. */
  month: string;
  worked_minutes: number;
  record_count: number;
  absence_dates: string[];
}

export interface PayloadPayTerm {
  id: string;
  employee_id: string;
  valid_from: string;
  kind: "hourly" | "monthly";
  amount_cents: number;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
}

export interface PayloadJournalEvent {
  id: string;
  kind: string;
  work_date: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  source: string | null;
  reason: string | null;
  actor_name: string;
  batch_id: string;
  created_at: string;
}

/** Ответ worktime_month плюс `month` («YYYY-MM»), который ставит загрузчик. */
export interface MonthPayload {
  month: string;
  masked: boolean;
  exported_at: string | null;
  paid_on: string | null;
  /**
   * Отпечаток последней выгрузки по сотрудникам (после переезда — из другой локации).
   * У провайдера (маска) в значении только `worked`.
   */
  export_snapshot: Record<string, SnapshotFingerprint> | null;
  changed_after_export: boolean;
  /** Месяц помечен изменённым из-за ставки минималки, записанной или отменённой после выгрузки. */
  changed_by_rate: boolean;
  changed_employee_ids: string[];
  /** 1-е числа выгруженных месяцев, изменённых после выгрузки. */
  changed_months: string[];
  employees: PayloadEmployee[];
  days: PayloadDay[];
  employee_months: PayloadEmployeeMonth[];
  absences: PayloadAbsence[];
  history: PayloadHistory[];
  /** null у провайдера (маска). */
  pay_terms: PayloadPayTerm[] | null;
}

/** Ответ worktime_employee_month: те же ключи по одному сотруднику и ещё четыре. */
export interface EmployeePayload extends MonthPayload {
  journal: PayloadJournalEvent[];
  member_ids: string[];
  member_ids_without_hours: string[];
}

// ── Вид ──────────────────────────────────────────────────────────────────────

/**
 * Отпечаток месяца сотрудника для «изменён после выгрузки» (§ 3.8): минуты отработанного,
 * отсутствия и к оплате. absence и paid null — «не посчитать».
 */
export interface ExportFingerprint {
  worked: number;
  absence: number | null;
  paid: number | null;
}

/** Отпечаток в ответе базы: у провайдера только `worked`. */
export type SnapshotFingerprint = Pick<ExportFingerprint, "worked"> & Partial<Omit<ExportFingerprint, "worked">>;

/**
 * Деньги строки. `reason: "masked"` — провайдер (маска): ставки, брутто и больничные
 * скрыты, и «нет часов по договору» было бы неправдой. Только в виде, не в money.ts.
 */
export type RowMoney = Omit<MoneyResult, "reason"> & { reason: MoneyResult["reason"] | "masked" };

export interface EmployeeRowView {
  employeeId: string;
  name: string;
  code: string | null;
  employmentType: string;
  days: Record<string, DayRecord>;
  workedMinutes: number;
  absenceMinutes: number | null;
  /** Минуты полного дня по договору (для отсутствия по дням); null — часов по договору нет. */
  dailyContractMinutes: number | null;
  money: RowMoney;
  findings: Finding[];
  /** Дни, которых нет в базе: K / U / UU / F из KEPwise (source "kepwise"), по возрастанию. */
  virtualDates: string[];
  status: "no_records" | "ok" | "findings" | "unconfirmed";
  /** Отпечаток в выгрузке → сейчас; null — не выгружался или не разошёлся. */
  exportDelta: { before: ExportFingerprint; after: ExportFingerprint } | null;
  trackingReason: string | null;
  /** Сотрудник в архиве (уволен и убран из списков) — бейдж «в архиве». */
  archived: boolean;
  // Для экранов (T9–T12): что внесено за месяц и откуда считать.
  weeklyHours: number | null;
  range: { start: string | null; end: string | null };
  grossCents: number | null;
  /** Дата выплаты сотрудника, если отличается от фирмы. */
  paidOn: string | null;
  note: string | null;
  addedManually: boolean;
  /** Одобренные отсутствия из KEPwise по датам месяца. */
  kepwiseAbsences: Record<string, KepwiseAbsence>;
  /**
   * Сохранённые неподтверждённые дни шаблона — все, и скрытые виртуальным днём тоже: их
   * «Подтвердить месяц» подтвердит или сотрёт. Тот же источник, что у статуса «unconfirmed».
   */
  unconfirmedCount: number;
  /** Из них скрыты отсутствием (виртуальный день или «прочее»): подтверждение их сотрёт. */
  unconfirmedHidden: number;
  /**
   * Открытый больничный (без даты конца), начатый не позже конца месяца: виртуальная K —
   * только в его первый день, остальные появятся, когда кадры поставят дату конца. Дата
   * начала; null — нет. У провайдера (маска) всегда null: что это больничный, не говорим.
   */
  openSickSince: string | null;
}

export interface WorktimeMonthView {
  month: string;
  calendar: MonthDay[];
  federalStateMissing: boolean;
  masked: boolean;
  exportedAt: string | null;
  changedAfterExport: boolean;
  /** Изменён после выгрузки из-за ставки минималки (платформа поправила её задним числом). */
  changedByRate: boolean;
  /** «YYYY-MM» */
  changedMonths: string[];
  paidOn: string | null;
  rows: EmployeeRowView[];
  trackingOff: EmployeeRowView[];
  unknownTypeCount: number;
  rate: WageRate | null;
}

export interface JournalEntry {
  id: string;
  kind: string;
  workDate: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  source: string | null;
  reason: string | null;
  actorName: string;
  batchId: string;
  createdAt: string;
}

export interface PayTermView {
  id: string;
  validFrom: string;
  kind: "hourly" | "monthly";
  amountCents: number;
  createdAt: string;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface WorktimeEmployeeView extends Omit<WorktimeMonthView, "rows" | "trackingOff" | "unknownTypeCount"> {
  row: EmployeeRowView;
  tracking: boolean;
  journal: JournalEntry[];
  /** Вся история ставок с отменёнными; null у провайдера (маска). */
  payTerms: PayTermView[] | null;
  nextEmployeeId: string | null;
  nextWithoutHoursId: string | null;
}

// ── Помощники ────────────────────────────────────────────────────────────────

function toRecord(d: PayloadDay): DayRecord {
  return {
    date: d.work_date,
    minutes: d.minutes,
    code: d.code,
    absentMinutes: d.absent_minutes,
    source: d.source,
    confirmed: d.confirmed,
    edited: d.edited,
  };
}

function toPayTerm(t: PayloadPayTerm): PayTerm {
  return {
    id: t.id,
    validFrom: t.valid_from,
    kind: t.kind,
    amountCents: t.amount_cents,
    createdAt: t.created_at,
    voidedAt: t.voided_at,
  };
}

/**
 * Сильнее то, что меняет смысл дня больше: болезнь > отпуск > неоплачиваемый > прочее.
 * "hidden" — больничный у провайдера, ранг тот же.
 */
const ABSENCE_RANK: Record<KepwiseAbsence, number> = { sick: 4, hidden: 4, vacation: 3, unpaid: 2, parental: 1, other: 1 };

/**
 * Отсутствия сотрудника по датам месяца. Без даты окончания (больничный без конца) —
 * только день начала (§ 3.2): дальше неизвестно, болеет ли человек.
 */
export function absenceMap(absences: PayloadAbsence[], employeeId: string, month: string): Map<string, KepwiseAbsence> {
  const { first, last } = monthBounds(month);
  const out = new Map<string, KepwiseAbsence>();
  for (const a of absences) {
    if (a.employee_id !== employeeId) continue;
    const from = a.starts_on > first ? a.starts_on : first;
    const end = a.ends_on ?? a.starts_on;
    const to = end < last ? end : last;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const had = out.get(d);
      if (!had || ABSENCE_RANK[a.kind] > ABSENCE_RANK[had]) out.set(d, a.kind);
    }
  }
  return out;
}

/** Рабочие дни недели фирмы: колонки календаря (24.12 и 31.12 — тоже, решение 6). */
function workdaysOf(calendar: MonthDay[]): Set<string> {
  return new Set(calendar.map((c) => c.day));
}

/** Праздники земли в месяце (включая выходные — для D-SUNDAY). */
function monthHolidays(month: string, state: FederalState | null): Set<string> {
  if (!state) return new Set();
  const out = new Set<string>();
  for (const d of publicHolidays(Number(month.slice(0, 4)), state).keys()) {
    if (d.startsWith(month)) out.add(d);
  }
  return out;
}

/** Отпечаток строки для сравнения с выгрузкой (§ 3.8). */
export function rowFingerprint(row: EmployeeRowView): ExportFingerprint {
  const worked = row.workedMinutes;
  const absence = row.absenceMinutes;
  return { worked, absence, paid: absence === null ? null : worked + absence };
}

/**
 * Отпечаток месяца для worktime_mark_exported (§ 3.8): по строкам таблицы (учёт ведётся),
 * ключ — сотрудник. Считается у вызывающего без маски — действие проверяет это до записи.
 */
export function exportSnapshot(view: Pick<WorktimeMonthView, "rows">): Record<string, ExportFingerprint> {
  const out: Record<string, ExportFingerprint> = {};
  for (const row of view.rows) out[row.employeeId] = rowFingerprint(row);
  return out;
}

/**
 * Разошлась ли строка с выгрузкой. По «к оплате»; если его нет ни там, ни тут — по
 * отработанному. У провайдера в отпечатке только отработанное — по нему.
 */
function exportDeltaFor(
  snapshot: MonthPayload["export_snapshot"],
  employeeId: string,
  after: ExportFingerprint,
  masked: boolean,
): EmployeeRowView["exportDelta"] {
  if (!snapshot) return null;
  if (masked) after = { worked: after.worked, absence: null, paid: null };
  const s = snapshot[employeeId];
  const before: ExportFingerprint = s
    ? { worked: Number(s.worked ?? 0), absence: s.absence ?? null, paid: s.paid ?? null }
    : { worked: 0, absence: masked ? null : 0, paid: masked ? null : 0 };
  const changed =
    masked || (before.paid === null && after.paid === null) ? before.worked !== after.worked : before.paid !== after.paid;
  return changed ? { before, after } : null;
}

/** Следующий сотрудник состава и следующий без часов — по кругу, без себя. */
export function employeeNav(
  employeeId: string,
  memberIds: string[],
  withoutHoursIds: string[],
): { nextEmployeeId: string | null; nextWithoutHoursId: string | null } {
  const at = memberIds.indexOf(employeeId);
  const order = [...memberIds.slice(at + 1), ...memberIds.slice(0, at + 1)].filter((id) => id !== employeeId);
  const without = new Set(withoutHoursIds);
  return {
    nextEmployeeId: order[0] ?? null,
    nextWithoutHoursId: order.find((id) => without.has(id)) ?? null,
  };
}

// ── Сборка ───────────────────────────────────────────────────────────────────

interface Ctx {
  payload: MonthPayload;
  month: string;
  calendar: MonthDay[];
  state: FederalState | null;
  week: VacationWeek;
  rate: WageRate | null;
  workdays: Set<string>;
  holidays: Set<string>;
  deadline: string;
  /** Сегодня в поясе фирмы — D-EMPTY и Werktage идущего месяца только до него. */
  today: string;
}

/** Сохранённые дни, отсутствия и виртуальные дни сотрудника — одни правила для строки и шаблона. */
function employeeDays(
  payload: MonthPayload,
  e: PayloadEmployee,
  month: string,
  workdays: Set<string>,
  holidays: Set<string>,
) {
  const records = payload.days.filter((d) => d.employee_id === e.id).map(toRecord);
  const saved: Record<string, DayRecord> = {};
  for (const r of records) saved[r.date] = r;
  const range = { start: e.start, end: e.end };
  const absences = absenceMap(payload.absences, e.id, month);
  // Виртуальные дни поверх сохранённых: заменяют только неподтверждённые дни шаблона.
  const virtual = virtualDays({ month, workdays, holidays, range, absences, saved, masked: payload.masked });
  return { records, saved, range, absences, virtual };
}

/**
 * Даты, которые «Заполнить будни» не трогает (§ 3.4): виртуальный день из KEPwise
 * (K / U / UU / F) и рабочий день, закрытый «прочим» отсутствием. Календарь и земля —
 * те же, что у вида месяца (worktimeCalendar).
 */
export function templateBlockedDates(
  payload: MonthPayload,
  employeeId: string,
  calendar: MonthDay[],
  state: FederalState | null,
): Set<string> {
  const e = payload.employees.find((x) => x.id === employeeId);
  if (!e) return new Set();
  const month = payload.month;
  const { virtual } = employeeDays(payload, e, month, workdaysOf(calendar), monthHolidays(month, state));
  const out = new Set([...Object.keys(virtual.days), ...virtual.closedDates]);
  // Открытый больничный: человек, скорее всего, ещё болеет — шаблон не пишет 8 ч с его начала.
  const since = openSickSince(payload, employeeId, month);
  if (since) {
    const { first, last } = monthBounds(month);
    for (let d = since > first ? since : first; d <= last; d = addDays(d, 1)) out.add(d);
  }
  return out;
}

/**
 * Самый ранний открытый больничный (ends_on null), начатый не позже конца месяца. Вид
 * "hidden" (маска провайдера) не считается: что это больничный, ему не говорим.
 */
export function openSickSince(payload: MonthPayload, employeeId: string, month: string): string | null {
  const { last } = monthBounds(month);
  let since: string | null = null;
  for (const a of payload.absences) {
    if (a.employee_id !== employeeId || a.kind !== "sick" || a.ends_on !== null || a.starts_on > last) continue;
    if (since === null || a.starts_on < since) since = a.starts_on;
  }
  return since;
}

function buildRow(ctx: Ctx, e: PayloadEmployee): EmployeeRowView {
  const { payload, month, rate } = ctx;
  const em = payload.employee_months.find((m) => m.employee_id === e.id) ?? null;
  const { records, saved, range, absences, virtual } = employeeDays(payload, e, month, ctx.workdays, ctx.holidays);
  const days: Record<string, DayRecord> = { ...saved, ...virtual.days };
  // Неподтверждённый день шаблона на дате «прочего» отсутствия confirm сотрёт — строка его не показывает.
  for (const date of virtual.hiddenSaved) delete days[date];
  const virtualDates = Object.keys(virtual.days).sort();
  const allDays = Object.values(days);
  // Сохранённые дни, которые остались в строке (не перекрыты виртуальными).
  const kept = records.filter((d) => days[d.date] === d);

  const workedMinutes = allDays.reduce((s, d) => s + (d.minutes ?? 0), 0);
  const daily = dailyContractMinutes(e.weekly_hours, ctx.week);
  // Оплачиваемое отсутствие из KEPwise (виртуальные K/U) — строка «в работе» и без
  // сохранённых дней (§ 3.3). Один праздник (F) или UU импортную строку не красит.
  const paidVirtual = Object.values(virtual.days).some((d) => d.code === "K" || d.code === "U");
  // «Нет часов по договору» — только у того, кто правда в работе: есть сохранённый день или K/U.
  const contractMissing =
    daily === null &&
    (records.length > 0 || paidVirtual) &&
    allDays.some((d) => absenceMinutes(d, null) === null && d.code !== "SU" && d.code !== "X");
  let absence: number | null = 0;
  for (const d of allDays) {
    let a = absenceMinutes(d, daily);
    // Виртуальная F без часов по договору у «тихого» сотрудника — 0, а не «не посчитать».
    if (a === null && d.source === "kepwise" && d.code === "F" && !contractMissing) a = 0;
    if (a === null) {
      absence = null;
      break;
    }
    absence += a;
  }

  const term = payTermFor(month, (payload.pay_terms ?? []).filter((t) => t.employee_id === e.id).map(toPayTerm));
  const grossCents = em?.gross_cents ?? null;
  // Часов отсутствия нет: виноват договор (нет weekly_hours у полного дня) или пустое поле
  // «отсутствовал» у SU — экран должен назвать то, что правда надо заполнить.
  const absenceUnknown =
    absence === null && !contractMissing && allDays.some((d) => d.code === "SU" && d.absentMinutes === null)
      ? ("absence_hours_missing" as const)
      : ("no_contract_hours" as const);
  const m = money({ workedMinutes, absenceMinutes: absence, rate, term, grossCents, absenceUnknown });

  // В проверки идут все дни строки (сохранённые и виртуальные); D-EMPTY включается только
  // при сохранённых записях (§ 3.5).
  const findings: Finding[] = dayFindings({
    month,
    days: allDays,
    closedDates: virtual.closedDates,
    savedCount: records.length,
    workdays: ctx.workdays,
    holidays: ctx.holidays,
    range,
    kepwiseAbsences: absences,
    today: ctx.today,
  });

  // M-AVG6. Идущий месяц (его конец не раньше сегодня) — числитель и знаменатель с одной
  // границей, как у D-EMPTY: только дни раньше сегодня (сегодняшний ещё идёт). Часы берутся
  // из дней самого ответа, а не из истории базы: в ней весь месяц, и «Заполнить будни» на
  // будущие дни раздувал бы среднее. Прошлые месяцы окна — история базы целиком.
  // Виртуальные дни в среднее не входят (§ 3.3): часов у них нет, Werktage уже без отсутствий.
  const own = payload.history.filter((h) => h.employee_id === e.id);
  const incomplete = monthBounds(month).last >= ctx.today;
  const yesterday = addDays(ctx.today, -1);
  const soFar = kept.filter((d) => d.date < ctx.today);
  const soFarRange = { start: range.start, end: range.end !== null && range.end < yesterday ? range.end : yesterday };
  const current = {
    month,
    workedMinutes: soFar.reduce((s, d) => s + (d.minutes ?? 0), 0),
    recordCount: soFar.length,
    werktage: werktage(month, ctx.state, soFarRange, new Set(own.find((h) => h.month.slice(0, 7) === month)?.absence_dates ?? [])),
  };
  const history = own
    .filter((h) => !(incomplete && h.month.slice(0, 7) === month))
    .map((h) => {
      const hm = h.month.slice(0, 7);
      return {
        month: hm,
        workedMinutes: h.worked_minutes,
        recordCount: h.record_count,
        werktage: werktage(hm, ctx.state, range, new Set(h.absence_dates)),
      };
    });
  // Начало месяца: в идущем ещё нет ни одной записи раньше сегодня — окно из 6 последних
  // ЗАВЕРШЁННЫХ месяцев (история базы отдаёт 6 прошлых), а не 5 прошлых плюс пустой текущий:
  // иначе нарушение «E» на полных 6 месяцах первого числа превращалось бы в прогноз.
  const avg =
    incomplete && current.recordCount === 0
      ? avgFinding({ month: shiftMonth(month, -1), history })
      : avgFinding({ month, history: incomplete ? [...history, current] : history });
  if (avg) findings.push(avg);

  // M-MILO — одна форма params для обоих случаев: { basis, shortfallCents (null — без
  // брутто не посчитать), rateCents (только у почасовой), wageCents }.
  if (rate && (m.verdict === "fail" || m.verdict === "rate_low")) {
    findings.push({
      code: "M-MILO",
      severity: "E",
      params: {
        basis: m.basis,
        shortfallCents: m.verdict === "fail" ? m.shortfallCents : null,
        ...(term?.kind === "hourly" ? { rateCents: term.amountCents } : {}),
        wageCents: rate.wageCents,
      },
    });
  }

  // Заработок минджобера: брутто, иначе оклад, иначе часы × своя ставка, иначе (null) — часы × минималка.
  const paidMinutes = workedMinutes + (absence ?? 0);
  const earningsCents =
    grossCents ??
    (term?.kind === "monthly"
      ? term.amountCents
      : term?.kind === "hourly"
        ? Math.round((paidMinutes * term.amountCents) / 60)
        : null);
  const mini = minijobFinding({ employmentType: e.employment_type, earningsCents, workedMinutes, rate });
  if (mini) findings.push(mini);

  const paidOn = em?.paid_on ?? payload.paid_on;
  if (paidOn && paidOn > ctx.deadline) {
    findings.push({ code: "M-PAYDATE", severity: "W", params: { paidOn, deadline: ctx.deadline } });
  }

  // «С записями» (§ 3.3): есть сохранённый день или оплачиваемое отсутствие из KEPwise —
  // виртуальные K/U (решение владельца 08.10: отпускнику весь месяц тоже считаем минимум и
  // вердикт). Один праздник (F) или неоплачиваемый отпуск (UU) сотрудника из импорта «тихим»
  // оставляют. Неподтверждённый день шаблона, скрытый виртуальным, всё равно считается:
  // сервер при подтверждении месяца его сотрёт, и кнопка «Подтвердить месяц» должна остаться.
  const status: EmployeeRowView["status"] =
    records.length === 0 && !paidVirtual
      ? "no_records"
      : records.some((d) => !d.confirmed)
        ? "unconfirmed"
        : findings.some((f) => f.severity === "E" || f.severity === "W")
          ? "findings"
          : "ok";

  const row: EmployeeRowView = {
    employeeId: e.id,
    name: e.full_name,
    code: e.employee_code,
    employmentType: e.employment_type,
    days,
    workedMinutes,
    absenceMinutes: absence,
    dailyContractMinutes: daily,
    money: payload.masked ? { ...m, reason: "masked" } : m,
    findings,
    virtualDates,
    status,
    exportDelta: null,
    trackingReason: e.tracking_reason,
    archived: e.archived_at != null,
    weeklyHours: e.weekly_hours,
    range,
    grossCents,
    paidOn: em?.paid_on ?? null,
    note: em?.note ?? null,
    addedManually: e.added_manually || Boolean(em?.added_manually),
    kepwiseAbsences: Object.fromEntries(absences),
    unconfirmedCount: records.filter((d) => !d.confirmed).length,
    unconfirmedHidden: records.filter((d) => !d.confirmed && days[d.date] !== d).length,
    openSickSince: payload.masked ? null : openSickSince(payload, e.id, month),
  };
  // Разница с выгрузкой (§ 3.8): отпуск, больничный, договор или неделя фирмы меняют месяц
  // без события в журнале — поэтому сравнивается отпечаток, а не только флаг базы.
  row.exportDelta = exportDeltaFor(payload.export_snapshot, e.id, rowFingerprint(row), payload.masked);
  return row;
}

function context(
  payload: MonthPayload,
  rates: WageRate[],
  calendar: MonthDay[],
  state: FederalState | null,
  week: VacationWeek,
  today: string,
): Ctx {
  const month = payload.month;
  return {
    payload,
    month,
    calendar,
    state,
    week,
    today,
    rate: rateFor(month, rates),
    workdays: workdaysOf(calendar),
    holidays: monthHolidays(month, state),
    deadline: lastBankDayOfNextMonth(month),
  };
}

/** Шапка месяца. `rows` — строки таблицы: их расхождение с выгрузкой поднимает плашку. */
function header(ctx: Ctx, rows: EmployeeRowView[]) {
  const p = ctx.payload;
  return {
    month: ctx.month,
    calendar: ctx.calendar,
    federalStateMissing: ctx.state === null,
    masked: p.masked,
    exportedAt: p.exported_at,
    changedAfterExport: p.changed_after_export || rows.some((r) => r.exportDelta !== null),
    changedByRate: p.changed_by_rate ?? false,
    changedMonths: p.changed_months.map((m) => m.slice(0, 7)),
    paidOn: p.paid_on,
    rate: ctx.rate,
  };
}

export function buildMonthView(
  payload: MonthPayload,
  rates: WageRate[],
  calendar: MonthDay[],
  state: FederalState | null,
  week: VacationWeek,
  today: string,
): WorktimeMonthView {
  const ctx = context(payload, rates, calendar, state, week, today);
  const rows: EmployeeRowView[] = [];
  const trackingOff: EmployeeRowView[] = [];
  let unknownTypeCount = 0;
  for (const e of payload.employees) {
    const row = buildRow(ctx, e);
    if (e.tracking) {
      rows.push(row);
      if (e.employment_type === "unknown") unknownTypeCount++;
    } else {
      trackingOff.push(row);
    }
  }
  return { ...header(ctx, rows), rows, trackingOff, unknownTypeCount };
}

export function buildEmployeeView(
  payload: EmployeePayload,
  employeeId: string,
  rates: WageRate[],
  calendar: MonthDay[],
  state: FederalState | null,
  week: VacationWeek,
  today: string,
): WorktimeEmployeeView | null {
  const e = payload.employees.find((x) => x.id === employeeId);
  if (!e) return null;
  const ctx = context(payload, rates, calendar, state, week, today);
  const row = buildRow(ctx, e);
  return {
    ...header(ctx, [row]),
    row,
    tracking: e.tracking,
    journal: payload.journal.map((j) => ({
      id: j.id,
      kind: j.kind,
      workDate: j.work_date,
      before: j.before,
      after: j.after,
      source: j.source,
      reason: j.reason,
      actorName: j.actor_name,
      batchId: j.batch_id,
      createdAt: j.created_at,
    })),
    payTerms:
      payload.pay_terms?.map((t) => ({
        id: t.id,
        validFrom: t.valid_from,
        kind: t.kind,
        amountCents: t.amount_cents,
        createdAt: t.created_at,
        voidedAt: t.voided_at,
        voidReason: t.void_reason,
      })) ?? null,
    ...employeeNav(employeeId, payload.member_ids, payload.member_ids_without_hours),
  };
}
