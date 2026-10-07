// src/lib/worktime/load-server.ts — загрузка месяца и сотрудника «Рабочего времени».
//
// Только I/O: расчёт вида — в view.ts (чистый, под тестами).
//
// Всё про учёт читается ОДНОЙ функцией на экран (worktime_month /
// worktime_employee_month, § 5.3 спека) клиентом человека, не сервисным ключом:
//   • у бухгалтера с одним правом `worktime` политики employees/leaves/sick_leaves
//     отдают ноль строк — фирма выглядела бы пустой;
//   • select-политики таблиц 232 отрезают платформенного админа целиком, а функция
//     отдаёт ему маскированный ответ (K → X, без ставок и брутто).
// Прямых select по таблицам учёта здесь нет и быть не должно. Ставки минималки —
// платформенная таблица, читают все вошедшие.
import "server-only";
import { isMonth, monthCalendar, type MonthDay } from "@/lib/fleet-usage/calendar";
import { ActionError } from "@/lib/actions/action-error";
import type { OrgSessionContext } from "@/lib/auth/session";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveFederalState } from "@/lib/scheduling/holidays";
import { createClient } from "@/lib/supabase/server";
import type { FederalState, VacationWeek } from "@/types/database";
import type { WageRate } from "./rates";
import { worktimeDbError } from "./require-server";
import {
  buildEmployeeView,
  buildMonthView,
  type EmployeePayload,
  type MonthPayload,
  type WorktimeEmployeeView,
  type WorktimeMonthView,
} from "./view";

type Db = Awaited<ReturnType<typeof createClient>>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Неделя фирмы, земля и колонки месяца — как у листа «Использование машин». */
export function worktimeCalendar(
  session: OrgSessionContext,
  month: string,
): { week: VacationWeek; state: FederalState | null; calendar: MonthDay[] } {
  const org = session.organization;
  const week: VacationWeek = session.company?.vacation_week ?? org.vacation_week ?? "mon_fri";
  const state = resolveFederalState(org, session.company);
  return { week, state, calendar: monthCalendar(month, week, state) };
}

/** Ставки минималки (с отменёнными: отменённую rateFor пропускает сам). Таблица — десятки строк. */
async function loadRates(supabase: Db): Promise<WageRate[]> {
  const { data, error } = await supabase
    .from("minimum_wage_rates")
    .select("id, valid_from, wage_cents, minijob_limit_cents, voided_at")
    .order("valid_from")
    .limit(500);
  if (error) throw worktimeDbError(error);
  return ((data ?? []) as { id: string; valid_from: string; wage_cents: number; minijob_limit_cents: number; voided_at: string | null }[]).map(
    (r) => ({
      id: r.id,
      validFrom: r.valid_from,
      wageCents: r.wage_cents,
      minijobLimitCents: r.minijob_limit_cents,
      voidedAt: r.voided_at,
    }),
  );
}

/** Ответ worktime_employee_month как есть (для действий: шаблон строится по нему). */
export async function fetchEmployeePayload(
  supabase: Db,
  orgId: string,
  employeeId: string,
  month: string,
): Promise<EmployeePayload> {
  const { data, error } = await supabase.rpc("worktime_employee_month", {
    p_org: orgId,
    p_employee: employeeId,
    p_month: `${month}-01`,
  });
  if (error) throw worktimeDbError(error);
  return { ...(data as Omit<EmployeePayload, "month">), month };
}

/** Таблица месяца. `month` — «YYYY-MM» (страница берёт его через resolveMonth). */
export async function loadWorktimeMonth(session: OrgSessionContext, month: string): Promise<WorktimeMonthView> {
  if (!isMonth(month)) throw new ActionError("errWorktimeBadInput");
  const supabase = await createClient();
  const [payloadRes, rates] = await Promise.all([
    supabase.rpc("worktime_month", { p_org: session.organization.id, p_month: `${month}-01` }),
    loadRates(supabase),
  ]);
  if (payloadRes.error) throw worktimeDbError(payloadRes.error);
  const payload: MonthPayload = { ...(payloadRes.data as Omit<MonthPayload, "month">), month };
  const { week, state, calendar } = worktimeCalendar(session, month);
  return buildMonthView(payload, rates, calendar, state, week, todayIn(session.organization.timezone));
}

/** Сотрудник за месяц: строка, журнал, история ставок, «следующий» и «следующий без часов». */
export async function loadWorktimeEmployee(
  session: OrgSessionContext,
  employeeId: string,
  month: string,
): Promise<WorktimeEmployeeView> {
  if (!isMonth(month)) throw new ActionError("errWorktimeBadInput");
  if (!UUID_RE.test(employeeId)) throw new ActionError("errRecordGone");
  const supabase = await createClient();
  const [payload, rates] = await Promise.all([
    fetchEmployeePayload(supabase, session.organization.id, employeeId, month),
    loadRates(supabase),
  ]);
  const { week, state, calendar } = worktimeCalendar(session, month);
  const view = buildEmployeeView(payload, employeeId, rates, calendar, state, week, todayIn(session.organization.timezone));
  if (!view) throw new ActionError("errRecordGone");
  return view;
}
