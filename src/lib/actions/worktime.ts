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
// часов (day-payload.ts — те же правила, что у worktime_save_days 233), чтобы отказ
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
import { dayPayload, isIsoDate } from "@/lib/worktime/day-payload";
import { fetchEmployeePayload, loadWorktimeMonth, worktimeCalendar } from "@/lib/worktime/load-server";
import { MAX_DAY_MINUTES, type DayEntry } from "@/lib/worktime/model";
import { requireWorktimeEdit, worktimeDbError } from "@/lib/worktime/require-server";
import { templateDays } from "@/lib/worktime/template";
import { splitGrossRows } from "@/lib/worktime/gross-apply";
import { exportSnapshot, templateBlockedDates, type MonthPayload } from "@/lib/worktime/view";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

/** Необязательный текст: пусто → null, длиннее предела — отказ. */
function optionalText(v: unknown, max: number): string | null {
  if (v == null) return null;
  if (typeof v !== "string") bad();
  const t = v.trim();
  if (t.length > max) bad();
  return t === "" ? null : t;
}

type DayInput = DayEntry | { date: string; clear: true };

// ── Дни ─────────────────────────────────────────────────────────────────────

/**
 * Пакет дней сотрудника за месяц: один день, «как вчера», правки строки. Элемент —
 * {date, minutes, code, absent_minutes} или {date, clear: true}; пустой день база тоже
 * читает как «стереть».
 */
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
 * «Заполнить будни» (§ 3.4): одно число — минуты на рабочий день. Дни строятся здесь по
 * ответу worktime_employee_month (календарь фирмы, праздники земли, занятость, уже
 * записанные даты) и пишутся одним пакетом с source 'template' (confirmed = false).
 * Даты с виртуальным днём из KEPwise (отпуск, больничный, праздник, «прочее») шаблон
 * не трогает — правила те же, что у вида месяца (templateBlockedDates).
 * Провайдеру отсутствия не видны — шаблон лёг бы поверх больничных, поэтому отказ.
 */
export async function applyTemplate(
  employeeId: string,
  month: string,
  minutes: number,
  reason?: string,
): Promise<{ batchId: string | null }> {
  const session = await requireWorktimeEdit();
  const emp = requireId(employeeId);
  const m = requireMonth(month);
  if (typeof minutes === "number" && Number.isInteger(minutes) && minutes > MAX_DAY_MINUTES) {
    throw new ActionError("errWorktimeDurationTooLong");
  }
  const perDay = intIn(minutes, 1, MAX_DAY_MINUTES);
  // Выгруженный месяц без причины не правится — шаблон тоже.
  const why = optionalText(reason, MAX_REASON);

  const supabase = await createClient();
  const orgId = session.organization.id;
  const payload = await fetchEmployeePayload(supabase, orgId, emp, m);
  if (payload.masked) throw new ActionError("errWorktimeTemplateMasked");
  const e = payload.employees.find((x) => x.id === emp);
  if (!e) throw new ActionError("errRecordGone");

  const { state, calendar } = worktimeCalendar(session, m);
  const { days } = templateDays({
    calendar,
    range: { start: e.start, end: e.end },
    existing: new Set(payload.days.filter((d) => d.employee_id === emp).map((d) => d.work_date)),
    blocked: templateBlockedDates(payload, emp, calendar, state),
    minutes: perDay,
  });
  if (days.length === 0) return { batchId: null };

  const { data, error } = await supabase.rpc("worktime_save_days", {
    p_org: orgId,
    p_employee: emp,
    p_days: days.map((d) => dayPayload(d, m)),
    p_source: "template",
    p_reason: why,
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
  return { batchId: (data as string | null) ?? null };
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
 * Брутто столбцом из Excel — вставка в колонку «Брутто» доски месяца, суммы по порядку
 * строк таблицы (gross-column.ts), после подтверждения.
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

/**
 * Пометка «выгружен»: exported_at и событие с отпечатком месяца по сотрудникам
 * ({employee_id: {worked, absence, paid}}, § 3.8) — по нему месяц потом видит, что
 * правка отпуска, договора или календаря изменила выгруженное. Отпечаток считает TS
 * по тому же виду, что видит бухгалтер. Провайдеру (маска) — отказ до записи: его
 * отпечаток без больничных разошёлся бы с бухгалтерским.
 */
export async function markMonthExported(month: string): Promise<void> {
  const session = await requireWorktimeEdit();
  const m = requireMonth(month);
  const view = await loadWorktimeMonth(session, m);
  if (view.masked) throw new ActionError("errWorktimeSupportSession");
  const supabase = await createClient();
  const { error } = await supabase.rpc("worktime_mark_exported", {
    p_org: session.organization.id,
    p_month: `${m}-01`,
    p_snapshot: exportSnapshot(view),
  });
  if (error) throw worktimeDbError(error);
  revalidateWorktime();
}
