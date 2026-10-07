"use server";

// src/lib/actions/worktime.ts — действия «Рабочего времени» (Arbeitszeit & Mindestlohn).
//
// Гард: `requireWorktimeEdit` — вход + субъект в организации + правка `worktime`
// вместе с платёжным барьером (canEditModule). Второй слой — функции 232: у
// authenticated на таблицы учёта только SELECT, запись идёт исключительно ими, и
// каждая сама проверяет право в локации, принадлежность сотрудника, причину у
// выгруженного месяца и пишет событие в журнал в той же транзакции.
//
// Здесь — форма входа: UUID, месяц «YYYY-MM», даты внутри месяца, сочетания кода и
// времени (model.dayError — те же правила, что у worktime_save_days), чтобы отказ
// говорил причину до похода в базу. Отказы базы — коды, worktimeDbError переводит их
// в ключи errWorktime*.
//
// Пакетные функции возвращают batch_id или null, если ничего не изменилось
// (шаблон на заполненный месяц, перенос пустого диапазона) — null отдаём как есть.
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { isMonth } from "@/lib/fleet-usage/calendar";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { MAX_SEARCH_RESULTS, likePattern, mergeFound, type FoundEmployee } from "@/lib/worktime/employee-search";
import { fetchEmployeePayload, worktimeCalendar } from "@/lib/worktime/load-server";
import {
  MAX_DAY_MINUTES,
  MAX_MONTH_SUM_MINUTES,
  dayError,
  netMinutes,
  type DayCode,
  type DayEntry,
} from "@/lib/worktime/model";
import { requireWorktimeEdit, worktimeDbError } from "@/lib/worktime/require-server";
import { templateDays, type TemplateAbsence } from "@/lib/worktime/template";
import { splitGrossRows } from "@/lib/worktime/gross-apply";
import { absenceMap, type MonthPayload } from "@/lib/worktime/view";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const CODES: readonly DayCode[] = ["K", "U", "UU", "F", "SA", "SU", "WE", "FREI", "X"];
/** Предел пакета дней — как у worktime_save_days. */
const MAX_DAYS = 400;
const MAX_REASON = 500;
const MAX_NOTE = 1000;
/** Потолок суммы: 10 000 000 € — выше это опечатка (как у вставки брутто). */
const MAX_CENTS = 1_000_000_000;

function revalidateWorktime() {
  revalidatePath("/worktime", "layout");
}

function bad(): never {
  throw new ActionError("errWorktimeBadInput");
}

function requireId(id: unknown): string {
  if (typeof id !== "string" || !UUID_RE.test(id)) throw new ActionError("errRecordGone");
  return id;
}

function requireMonth(m: unknown): string {
  if (!isMonth(m)) bad();
  return m;
}

/** Настоящая календарная дата «YYYY-MM-DD» (не 2026-02-30). */
function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function requireDate(v: unknown): string {
  if (!isIsoDate(v)) throw new ActionError("errDateInvalid");
  return v;
}

function optionalDate(v: unknown): string | null {
  if (v == null || v === "") return null;
  return requireDate(v);
}

function intIn(v: unknown, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) bad();
  return v;
}

function optionalInt(v: unknown, min: number, max: number): number | null {
  return v == null ? null : intIn(v, min, max);
}

/** Минуты Dauer / Summe: целое ≥ 0; больше предела — своя причина ('duration_too_long'), а не «нечитаемо». */
function optionalDuration(v: unknown, max: number): number | null {
  if (typeof v === "number" && Number.isInteger(v) && v > max) throw new ActionError("errWorktimeDurationTooLong");
  return optionalInt(v, 0, max);
}

function optionalClock(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (typeof v !== "string" || !CLOCK_RE.test(v)) bad();
  return v;
}

/** Необязательный текст: пусто → null, длиннее предела — отказ. */
function optionalText(v: unknown, max: number): string | null {
  if (v == null) return null;
  if (typeof v !== "string") bad();
  const t = v.trim();
  if (t.length > max) bad();
  return t === "" ? null : t;
}

function dayErrorKey(e: DayEntry): string | null {
  const err = dayError(e);
  if (err === "negative_time") return "errWorktimeNegativeTime";
  // SQL отвечает на «часы отсутствия без SA/SU» тем же code_with_times.
  if (err === "code_with_times" || err === "absent_without_code") return "errWorktimeCodeWithTimes";
  return null;
}

type DayInput = DayEntry | { date: string; clear: true };

/** Проверенный день пакета → элемент p_days функции worktime_save_days. */
function dayPayload(raw: unknown, month: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object") bad();
  const r = raw as Record<string, unknown>;
  const date = requireDate(r.date);
  if (!date.startsWith(`${month}-`)) bad();
  if (r.clear === true) return { date, clear: true };

  const e: DayEntry = {
    date,
    startsAt: optionalClock(r.startsAt),
    endsAt: optionalClock(r.endsAt),
    pauseMinutes: optionalInt(r.pauseMinutes, 0, 720),
    code: r.code == null || r.code === "" ? null : CODES.includes(r.code as DayCode) ? (r.code as DayCode) : bad(),
    absentMinutes: optionalInt(r.absentMinutes, 0, 1440),
    writtenMinutes: optionalDuration(r.writtenMinutes, MAX_DAY_MINUTES),
    recordedOn: optionalDate(r.recordedOn),
  };
  const key = dayErrorKey(e);
  if (key) throw new ActionError(key);
  // Одна дата записи без времени, кода и Dauer база читает как «стереть день» (решение 28):
  // существующий день пропал бы. Стирание — только явным { clear: true }.
  if (
    e.recordedOn !== null &&
    e.startsAt === null &&
    e.endsAt === null &&
    e.pauseMinutes === null &&
    e.code === null &&
    e.absentMinutes === null &&
    e.writtenMinutes === null
  ) {
    throw new ActionError("wtRecordedOnly");
  }
  return {
    date: e.date,
    starts_at: e.startsAt,
    ends_at: e.endsAt,
    pause_minutes: e.pauseMinutes,
    code: e.code,
    absent_minutes: e.absentMinutes,
    written_minutes: e.writtenMinutes,
    recorded_on: e.recordedOn,
  };
}

// ── Дни ─────────────────────────────────────────────────────────────────────

/** Пакет дней сотрудника за месяц: один день, «как вчера», правки строки. Пустой день или clear — стереть. */
export async function saveDays(
  employeeId: string,
  month: string,
  days: DayInput[],
  reason?: string,
): Promise<{ batchId: string | null }> {
  const session = await requireWorktimeEdit();
  const emp = requireId(employeeId);
  const m = requireMonth(month);
  if (!Array.isArray(days) || days.length > MAX_DAYS) bad();
  const items = days.map((d) => dayPayload(d, m));
  if (new Set(items.map((d) => d.date)).size !== items.length) bad();
  const why = optionalText(reason, MAX_REASON);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("worktime_save_days", {
    p_org: session.organization.id,
    p_employee: emp,
    p_days: items,
    p_source: "manual",
    p_reason: why,
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
  return { batchId: (data as string | null) ?? null };
}

/**
 * «Заполнить будни»: дни строятся здесь по ответу worktime_employee_month (календарь
 * фирмы, праздники земли, одобренные отпуска и больничные, занятость, уже записанные
 * даты) и пишутся одним пакетом с source 'template' (confirmed = false).
 * Провайдеру отсутствия не видны — шаблон лёг бы поверх больничных, поэтому отказ.
 */
export async function applyTemplate(
  employeeId: string,
  month: string,
  t: { startsAt: string; endsAt: string; pauseMinutes: number },
  reason?: string,
): Promise<{ batchId: string | null; notes: string[] }> {
  const session = await requireWorktimeEdit();
  const emp = requireId(employeeId);
  const m = requireMonth(month);
  const startsAt = optionalClock(t?.startsAt);
  const endsAt = optionalClock(t?.endsAt);
  if (!startsAt || !endsAt) bad();
  const pauseMinutes = intIn(t.pauseMinutes, 0, 720);
  const net = netMinutes(startsAt, endsAt, pauseMinutes);
  if (net === null || net <= 0) throw new ActionError("errWorktimeNegativeTime");
  // Выгруженный месяц без причины не правится — шаблон тоже.
  const why = optionalText(reason, MAX_REASON);

  const supabase = await createClient();
  const orgId = session.organization.id;
  const payload = await fetchEmployeePayload(supabase, orgId, emp, m);
  if (payload.masked) throw new ActionError("errWorktimeTemplateMasked");
  const e = payload.employees.find((x) => x.id === emp);
  if (!e) throw new ActionError("errRecordGone");

  const { state, calendar } = worktimeCalendar(session, m);
  const absences = absenceMap(payload.absences, emp, m) as Map<string, TemplateAbsence>;
  const { days, notes } = templateDays({
    calendar,
    range: { start: e.start, end: e.end },
    existing: new Set(payload.days.filter((d) => d.employee_id === emp).map((d) => d.work_date)),
    absences,
    startsAt,
    endsAt,
    pauseMinutes,
    federalStateMissing: state === null,
  });
  if (days.length === 0) return { batchId: null, notes };

  const { data, error } = await supabase.rpc("worktime_save_days", {
    p_org: orgId,
    p_employee: emp,
    p_days: days.map((d) => ({
      date: d.date,
      starts_at: d.startsAt,
      ends_at: d.endsAt,
      pause_minutes: d.pauseMinutes,
      code: d.code,
    })),
    p_source: "template",
    p_reason: why,
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
  return { batchId: (data as string | null) ?? null, notes };
}

/**
 * «Подтвердить месяц»: дни шаблона становятся подтверждёнными. Возвращает их число.
 * Выгруженный месяц — с причиной (решение 22): после подтверждения он изменён.
 */
export async function confirmMonth(employeeId: string, month: string, reason?: string): Promise<number> {
  const session = await requireWorktimeEdit();
  const emp = requireId(employeeId);
  const m = requireMonth(month);
  const why = optionalText(reason, MAX_REASON);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("worktime_confirm_days", {
    p_org: session.organization.id,
    p_employee: emp,
    p_month: `${m}-01`,
    p_reason: why,
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
  return Number(data ?? 0);
}

/**
 * Перенести дни [from, to] к другому сотруднику и/или сдвинуть на shiftDays.
 * Занятая цель без replace — errWorktimeTargetHasDays с датами: UI спрашивает «заменить?».
 */
export async function moveDays(input: {
  fromEmployeeId: string;
  toEmployeeId: string;
  from: string;
  to: string;
  shiftDays: number;
  replace: boolean;
  reason?: string;
}): Promise<{ batchId: string | null }> {
  const session = await requireWorktimeEdit();
  if (!input || typeof input !== "object") bad();
  const fromEmp = requireId(input.fromEmployeeId);
  const toEmp = requireId(input.toEmployeeId);
  const from = requireDate(input.from);
  const to = requireDate(input.to);
  if (to < from) bad();
  const shift = intIn(input.shiftDays, -366, 366);
  if (fromEmp === toEmp && shift === 0) bad();
  if (typeof input.replace !== "boolean") bad();
  const why = optionalText(input.reason, MAX_REASON);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("worktime_move_days", {
    p_org: session.organization.id,
    p_from_employee: fromEmp,
    p_to_employee: toEmp,
    p_from: from,
    p_to: to,
    p_shift_days: shift,
    p_replace: input.replace,
    p_reason: why,
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
  return { batchId: (data as string | null) ?? null };
}

/**
 * Состав месяца — для выбора «кому перенести дни». Читает ту же функцию месяца
 * (worktime_month): у бухгалтера с одним правом `worktime` политики employees
 * отдают ноль строк, прямой select показал бы пустой список. Нужен тому, кто
 * переносит, — поэтому гард правки.
 */
export async function listMonthEmployees(month: string): Promise<{ id: string; name: string; code: string | null }[]> {
  const session = await requireWorktimeEdit();
  const m = requireMonth(month);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("worktime_month", { p_org: session.organization.id, p_month: `${m}-01` });
  if (error) throw worktimeDbError(error);
  const payload = data as Pick<MonthPayload, "employees">;
  return payload.employees.map((e) => ({ id: e.id, name: e.full_name, code: e.employee_code }));
}

/**
 * Поиск сотрудника для «Добавить в месяц»: вся организация, включая архив (§ 6.1) —
 * уволенному за прошлый месяц ещё выплачивают. Бухгалтер с одним правом `worktime`
 * не читает `employees` через RLS, поэтому читаем сервисным ключом — строго после
 * гарда, по организации сессии и минимумом колонок (имя, Pers.-Nr., признак архива).
 * Запись всё равно идёт функцией базы с её проверками. Не больше 20 совпадений.
 */
export async function searchEmployeesForMonth(month: string, query: string): Promise<FoundEmployee[]> {
  const session = await requireWorktimeEdit();
  requireMonth(month);
  if (typeof query !== "string") bad();
  const pattern = likePattern(query);
  if (!pattern) return [];

  const admin = createAdminClient();
  const orgId = session.organization.id;
  const base = () =>
    admin.from("employees").select("id, full_name, employee_code, archived_at").eq("organization_id", orgId);
  const [byName, byCode] = await Promise.all([
    base().ilike("full_name", pattern).order("full_name").limit(MAX_SEARCH_RESULTS),
    base().ilike("employee_code", pattern).order("full_name").limit(MAX_SEARCH_RESULTS),
  ]);
  if (byName.error || byCode.error) {
    console.error("[worktime] search", (byName.error ?? byCode.error)?.message);
    throw new ActionError("error");
  }
  const toFound = (rows: { id: string; full_name: string; employee_code: string | null; archived_at: string | null }[]) =>
    rows.map((r) => ({ id: r.id, name: r.full_name, code: r.employee_code, archived: r.archived_at !== null }));
  return mergeFound(toFound(byName.data ?? []), toFound(byCode.data ?? []));
}

/**
 * Отменить пакет (шаблон, перенос, правку) новыми событиями; поправленное после пакета
 * (и подтверждённое) не трогается. `undone: false` — откатывать было нечего.
 */
export async function undoBatch(batchId: string, reason?: string): Promise<{ undone: boolean }> {
  const session = await requireWorktimeEdit();
  const batch = requireId(batchId);
  const why = optionalText(reason, MAX_REASON);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("worktime_undo_batch", {
    p_org: session.organization.id,
    p_batch: batch,
    p_reason: why,
  });
  if (error) throw worktimeDbError(error);
  const undone = data != null;
  if (undone) revalidateWorktime();
  return { undone };
}

// ── Месяц сотрудника и фирмы ────────────────────────────────────────────────

/**
 * Поля месяца сотрудника. Ключ не передан — не меняется; null — очистить.
 * `addedManually: false` — убрать из месяца добавленного по ошибке (§ 6.1).
 */
export async function saveEmployeeMonth(
  employeeId: string,
  month: string,
  fields: {
    writtenTotalMinutes?: number | null;
    grossCents?: number | null;
    paidOn?: string | null;
    note?: string | null;
    addedManually?: false;
  },
  reason?: string,
): Promise<void> {
  const session = await requireWorktimeEdit();
  const emp = requireId(employeeId);
  const m = requireMonth(month);
  if (!fields || typeof fields !== "object") bad();
  const p: Record<string, unknown> = {};
  if (fields.writtenTotalMinutes !== undefined) p.written_total_minutes = optionalDuration(fields.writtenTotalMinutes, MAX_MONTH_SUM_MINUTES);
  if (fields.grossCents !== undefined) p.gross_cents = optionalInt(fields.grossCents, 0, MAX_CENTS);
  if (fields.paidOn !== undefined) p.paid_on = optionalDate(fields.paidOn);
  if (fields.note !== undefined) p.note = optionalText(fields.note, MAX_NOTE);
  // Добавляют в месяц отдельным действием (addEmployeeToMonth); здесь — только снять.
  if (fields.addedManually !== undefined) {
    if (fields.addedManually !== false) bad();
    p.added_manually = false;
  }
  if (Object.keys(p).length === 0) return;
  const why = optionalText(reason, MAX_REASON);

  const supabase = await createClient();
  const { error } = await supabase.rpc("worktime_save_employee_month", {
    p_org: session.organization.id,
    p_employee: emp,
    p_month: `${m}-01`,
    p_fields: p,
    p_reason: why,
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
}

/** «Добавить сотрудника в месяц» — в т. ч. из архива (§ 6.1). Выгруженный месяц — с причиной. */
export async function addEmployeeToMonth(employeeId: string, month: string, reason?: string): Promise<void> {
  const session = await requireWorktimeEdit();
  const emp = requireId(employeeId);
  const m = requireMonth(month);
  const why = optionalText(reason, MAX_REASON);
  const supabase = await createClient();
  const { error } = await supabase.rpc("worktime_add_to_month", {
    p_org: session.organization.id,
    p_employee: emp,
    p_month: `${m}-01`,
    p_reason: why,
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
}

/** Дата выплаты фирмы за месяц; null — снять. Выгруженный месяц — с причиной. */
export async function saveMonthPaidOn(month: string, paidOn: string | null, reason?: string): Promise<void> {
  const session = await requireWorktimeEdit();
  const m = requireMonth(month);
  const date = optionalDate(paidOn);
  const why = optionalText(reason, MAX_REASON);
  const supabase = await createClient();
  const { error } = await supabase.rpc("worktime_save_month", {
    p_org: session.organization.id,
    p_month: `${m}-01`,
    p_paid_on: date,
    p_reason: why,
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
}

/** Учёт ведётся / не ведётся (Geschäftsführer, Büro); причина — для фильтра «учёт не ведётся». */
export async function setTracking(employeeId: string, tracking: boolean, reason: string): Promise<void> {
  const session = await requireWorktimeEdit();
  const emp = requireId(employeeId);
  if (typeof tracking !== "boolean") bad();
  const why = optionalText(reason, MAX_REASON);
  const supabase = await createClient();
  const { error } = await supabase.rpc("worktime_set_tracking", {
    p_org: session.organization.id,
    p_employee: emp,
    p_tracking: tracking,
    p_reason: why,
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
}

// ── Ставки ──────────────────────────────────────────────────────────────────

/** Почасовая ставка или оклад с даты. Только дописывается. */
export async function addPayTerms(
  employeeId: string,
  input: { validFrom: string; kind: "hourly" | "monthly"; amountCents: number },
): Promise<void> {
  const session = await requireWorktimeEdit();
  const emp = requireId(employeeId);
  if (!input || typeof input !== "object") bad();
  const validFrom = requireDate(input.validFrom);
  if (input.kind !== "hourly" && input.kind !== "monthly") bad();
  const amount = intIn(input.amountCents, 1, MAX_CENTS);
  const supabase = await createClient();
  const { error } = await supabase.rpc("worktime_add_pay_terms", {
    p_org: session.organization.id,
    p_employee: emp,
    p_valid_from: validFrom,
    p_kind: input.kind,
    p_amount_cents: amount,
  });
  // Действующая ставка на эту дату уже есть (уникальный индекс 232 по
  // (employee_id, valid_from) среди неотменённых): «Такая запись уже есть» не
  // сказал бы, что делать — называем выход.
  if (error?.code === "23505") {
    console.error("[worktime] addPayTerms", error.message);
    throw new ActionError("errWorktimePayTermsExists");
  }
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
}

/** Отменить ставку с причиной: запись остаётся в истории зачёркнутой. */
export async function voidPayTerms(termsId: string, reason: string): Promise<void> {
  const session = await requireWorktimeEdit();
  const id = requireId(termsId);
  const why = optionalText(reason, MAX_REASON);
  if (!why) throw new ActionError("errWorktimeReasonRequired");
  const supabase = await createClient();
  const { error } = await supabase.rpc("worktime_void_pay_terms", {
    p_org: session.organization.id,
    p_terms: id,
    p_reason: why,
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
}

/**
 * Брутто столбцом из Excel — после предпросмотра сопоставления (gross-paste.ts).
 * Каждая строка — своя запись функцией месяца сотрудника (с событием в журнале).
 *
 * Пакет не обрывается на середине: отказ по одному человеку (переехал, удалён) идёт в
 * `failed` с кодом, остальные пишутся. Та же сумма, что уже внесена, — `unchanged`.
 * Гард, форма входа и чтение текущего брутто отказывают ДО первой записи. Выгруженный
 * месяц требует причину — её получает каждая запись.
 */
export async function applyGrossPaste(
  month: string,
  rows: { employeeId: string; cents: number }[],
  reason?: string,
): Promise<{ saved: number; unchanged: number; failed: { employeeId: string; code: string }[] }> {
  const session = await requireWorktimeEdit();
  const m = requireMonth(month);
  if (!Array.isArray(rows) || rows.length > 2000) bad();
  const items = rows.map((r) => {
    if (!r || typeof r !== "object") bad();
    return { employeeId: requireId(r.employeeId), cents: intIn(r.cents, 0, MAX_CENTS) };
  });
  // Две суммы одному человеку — не угадываем, какая верная.
  if (new Set(items.map((r) => r.employeeId)).size !== items.length) bad();
  const why = optionalText(reason, MAX_REASON);

  const supabase = await createClient();
  const orgId = session.organization.id;
  // Текущее брутто месяца — чтобы не считать «записанным» то, что не изменилось.
  const { data: monthData, error: monthError } = await supabase.rpc("worktime_month", {
    p_org: orgId,
    p_month: `${m}-01`,
  });
  if (monthError) throw worktimeDbError(monthError);
  const payload = monthData as Pick<MonthPayload, "masked" | "employee_months">;
  // Провайдеру брутто не видно и писать его нельзя — одна причина на весь пакет.
  if (payload.masked) throw new ActionError("errWorktimeSupportSession");
  const current = new Map(payload.employee_months.map((em) => [em.employee_id, em.gross_cents]));
  const { toWrite, unchanged } = splitGrossRows(items, current);

  let saved = 0;
  const failed: { employeeId: string; code: string }[] = [];
  // Волнами по 8: сто человек — не сто последовательных походов в базу.
  for (let i = 0; i < toWrite.length; i += 8) {
    const wave = toWrite.slice(i, i + 8);
    const results = await Promise.all(
      wave.map((r) =>
        supabase.rpc("worktime_save_employee_month", {
          p_org: orgId,
          p_employee: r.employeeId,
          p_month: `${m}-01`,
          p_fields: { gross_cents: r.cents },
          p_reason: why,
        }),
      ),
    );
    results.forEach((res, k) => {
      if (res.error) failed.push({ employeeId: wave[k].employeeId, code: worktimeDbError(res.error).digest });
      else saved++;
    });
  }
  if (saved > 0) revalidateWorktime();
  return { saved, unchanged, failed };
}

/** Пометка «выгружен»: exported_at и событие с итогами месяца. */
export async function markMonthExported(month: string): Promise<void> {
  const session = await requireWorktimeEdit();
  const m = requireMonth(month);
  const supabase = await createClient();
  const { error } = await supabase.rpc("worktime_mark_exported", {
    p_org: session.organization.id,
    p_month: `${m}-01`,
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
}
