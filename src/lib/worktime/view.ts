// src/lib/worktime/view.ts — сборка вида месяца из ответа worktime_month /
// worktime_employee_month (миграция 232), ставок минималки и календаря.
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
// Время из Postgres приходит «HH:MM:SS» — приводится к «HH:MM», как в DayEntry.
import { monthBounds, type MonthDay } from "@/lib/fleet-usage/calendar";
import { publicHolidays } from "@/lib/scheduling/holidays";
import { addDays } from "@/lib/tourenplanung/week";
import type { FederalState, VacationWeek } from "@/types/database";
import { avgFinding, dayFindings, type Finding, type KepwiseAbsence } from "./checks";
import { lastBankDayOfNextMonth, werktage } from "./law";
import { absenceMinutes, dailyContractMinutes, netMinutes, type DayCode, type DayRecord } from "./model";
import { minijobFinding, money, type MoneyResult } from "./money";
import { payTermFor, rateFor, type PayTerm, type WageRate } from "./rates";

// ── Ответ базы (ключи — как в worktime_payload, миграция 232) ─────────────────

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
  starts_at: string | null;
  ends_at: string | null;
  pause_minutes: number | null;
  /** У провайдера `K` приходит как `X`. */
  code: DayCode | null;
  absent_minutes: number | null;
  net_minutes: number | null;
  written_minutes: number | null;
  recorded_on: string | null;
  source: DayRecord["source"];
  confirmed: boolean;
  edited: boolean;
}

export interface PayloadEmployeeMonth {
  employee_id: string;
  month: string;
  written_total_minutes: number | null;
  /** null у провайдера (маска) или не внесено. */
  gross_cents: number | null;
  paid_on: string | null;
  note: string | null;
  added_manually: boolean;
}

export interface PayloadAbsence {
  employee_id: string;
  starts_on: string;
  /** null — больничный без конца. */
  ends_on: string | null;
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
  /** {employee_id: минуты} последней выгрузки (после переезда — из другой локации). */
  export_snapshot: Record<string, number> | null;
  changed_after_export: boolean;
  /** Месяц помечен изменённым из-за ставки минималки, записанной или отменённой после выгрузки. */
  changed_by_rate: boolean;
  changed_employee_ids: string[];
  /** 1-е числа выгруженных месяцев, изменённых после выгрузки. */
  changed_months: string[];
  prev_days: { employee_id: string; work_date: string; starts_at: string | null; ends_at: string }[];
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
  money: RowMoney;
  findings: Finding[];
  status: "no_records" | "ok" | "findings" | "unconfirmed";
  exportDelta: { before: number; after: number } | null;
  trackingReason: string | null;
  /** Сотрудник в архиве (уволен и убран из списков) — бейдж «в архиве». */
  archived: boolean;
  // Для экранов (T9–T12): что внесено за месяц и откуда считать.
  weeklyHours: number | null;
  range: { start: string | null; end: string | null };
  writtenTotalMinutes: number | null;
  grossCents: number | null;
  /** Дата выплаты сотрудника, если отличается от фирмы. */
  paidOn: string | null;
  note: string | null;
  addedManually: boolean;
  /** Одобренные отсутствия из KEPwise по датам месяца. */
  kepwiseAbsences: Record<string, KepwiseAbsence>;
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

/** «08:00:00» → «08:00». */
function hhmm(t: string | null): string | null {
  return t ? t.slice(0, 5) : null;
}

function toRecord(d: PayloadDay): DayRecord {
  const startsAt = hhmm(d.starts_at);
  const endsAt = hhmm(d.ends_at);
  return {
    date: d.work_date,
    startsAt,
    endsAt,
    pauseMinutes: d.pause_minutes,
    code: d.code,
    absentMinutes: d.absent_minutes,
    writtenMinutes: d.written_minutes,
    recordedOn: d.recorded_on,
    netMinutes: d.net_minutes ?? netMinutes(startsAt, endsAt, d.pause_minutes),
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

/** Сильнее то, что меняет смысл дня больше: болезнь > отпуск > неоплачиваемый > прочее. */
const ABSENCE_RANK: Record<KepwiseAbsence, number> = { sick: 4, vacation: 3, unpaid: 2, other: 1 };

/** Отсутствия сотрудника по датам месяца (больничный без конца — до конца месяца). */
export function absenceMap(absences: PayloadAbsence[], employeeId: string, month: string): Map<string, KepwiseAbsence> {
  const { first, last } = monthBounds(month);
  const out = new Map<string, KepwiseAbsence>();
  for (const a of absences) {
    if (a.employee_id !== employeeId) continue;
    const from = a.starts_on > first ? a.starts_on : first;
    const end = a.ends_on ?? last;
    const to = end < last ? end : last;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const had = out.get(d);
      if (!had || ABSENCE_RANK[a.kind] > ABSENCE_RANK[had]) out.set(d, a.kind);
    }
  }
  return out;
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

function buildRow(ctx: Ctx, e: PayloadEmployee): EmployeeRowView {
  const { payload, month, rate } = ctx;
  const records = payload.days.filter((d) => d.employee_id === e.id).map(toRecord);
  const days: Record<string, DayRecord> = {};
  for (const r of records) days[r.date] = r;

  const em = payload.employee_months.find((m) => m.employee_id === e.id) ?? null;
  const range = { start: e.start, end: e.end };
  const absences = absenceMap(payload.absences, e.id, month);
  const prev = payload.prev_days.find((p) => p.employee_id === e.id && p.ends_at);

  // Ночная смена — на дату начала: она уже в строке своей даты.
  const workedMinutes = records.reduce((s, d) => s + (d.netMinutes ?? 0), 0);
  const daily = dailyContractMinutes(e.weekly_hours, ctx.week);
  let absence: number | null = 0;
  for (const d of records) {
    const a = absenceMinutes(d, daily);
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
  const contractMissing = daily === null && records.some((d) => absenceMinutes(d, null) === null && d.code !== "SU" && d.code !== "X");
  const absenceUnknown =
    absence === null && !contractMissing && records.some((d) => d.code === "SU" && d.absentMinutes === null)
      ? ("absence_hours_missing" as const)
      : ("no_contract_hours" as const);
  const m = money({ workedMinutes, absenceMinutes: absence, rate, term, grossCents, absenceUnknown });

  const findings: Finding[] = dayFindings({
    month,
    days: records,
    prevDayEnd: prev ? { date: prev.work_date, startsAt: hhmm(prev.starts_at), endsAt: hhmm(prev.ends_at) as string } : null,
    workdays: ctx.workdays,
    holidays: ctx.holidays,
    range,
    kepwiseAbsences: absences,
    writtenTotal: em?.written_total_minutes ?? null,
    today: ctx.today,
  });

  // M-AVG6. Идущий месяц (его конец не раньше сегодня) — числитель и знаменатель с одной
  // границей, как у D-EMPTY: только дни раньше сегодня (сегодняшний ещё идёт). Часы берутся
  // из дней самого ответа, а не из истории базы: в ней весь месяц, и «Заполнить будни» на
  // будущие дни раздувал бы среднее. Прошлые месяцы окна — история базы целиком.
  const own = payload.history.filter((h) => h.employee_id === e.id);
  const incomplete = monthBounds(month).last >= ctx.today;
  const yesterday = addDays(ctx.today, -1);
  const soFar = records.filter((d) => d.date < ctx.today);
  const soFarRange = { start: range.start, end: range.end !== null && range.end < yesterday ? range.end : yesterday };
  const current = {
    month,
    workedMinutes: soFar.reduce((s, d) => s + (d.netMinutes ?? 0), 0),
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
  const avg = avgFinding({ month, history: incomplete ? [...history, current] : history });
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

  const status: EmployeeRowView["status"] =
    records.length === 0
      ? "no_records"
      : records.some((d) => !d.confirmed)
        ? "unconfirmed"
        : findings.some((f) => f.severity === "E" || f.severity === "W")
          ? "findings"
          : "ok";

  // Разница с выгрузкой: цифра «в выгрузке» → сейчас. Снимок — сумма net_minutes по дням.
  // Только когда часы правда разошлись: «в выгрузке 160:00 → сейчас 160:00» ничего не
  // говорит (день правили и вернули, поменяли ставку). Плашка месяца — по базе.
  let exportDelta: EmployeeRowView["exportDelta"] = null;
  if (payload.export_snapshot) {
    const before = Number(payload.export_snapshot[e.id] ?? 0);
    if (before !== workedMinutes) exportDelta = { before, after: workedMinutes };
  }

  return {
    employeeId: e.id,
    name: e.full_name,
    code: e.employee_code,
    employmentType: e.employment_type,
    days,
    workedMinutes,
    absenceMinutes: absence,
    money: payload.masked ? { ...m, reason: "masked" } : m,
    findings,
    status,
    exportDelta,
    trackingReason: e.tracking_reason,
    archived: e.archived_at != null,
    weeklyHours: e.weekly_hours,
    range,
    writtenTotalMinutes: em?.written_total_minutes ?? null,
    grossCents,
    paidOn: em?.paid_on ?? null,
    note: em?.note ?? null,
    addedManually: e.added_manually || Boolean(em?.added_manually),
    kepwiseAbsences: Object.fromEntries(absences),
  };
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
    // Рабочие дни недели фирмы: колонки календаря (24.12 и 31.12 — тоже, решение 6).
    workdays: new Set(calendar.map((c) => c.day)),
    holidays: monthHolidays(month, state),
    deadline: lastBankDayOfNextMonth(month),
  };
}

function header(ctx: Ctx) {
  const p = ctx.payload;
  return {
    month: ctx.month,
    calendar: ctx.calendar,
    federalStateMissing: ctx.state === null,
    masked: p.masked,
    exportedAt: p.exported_at,
    changedAfterExport: p.changed_after_export,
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
  return { ...header(ctx), rows, trackingOff, unknownTypeCount };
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
  return {
    ...header(ctx),
    row: buildRow(ctx, e),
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
