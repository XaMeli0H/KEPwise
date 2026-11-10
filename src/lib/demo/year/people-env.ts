// src/lib/demo/year/people-env.ts — общее окружение подчастей «people»: кадровые карточки,
// отсутствия и рабочее время. Подчасти пишут в одни и те же таблицы людей, поэтому читают
// одного и того же сотрудника из одного места — иначе даты и коды разъедутся.
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysIso } from "@/lib/marktzugang/dates";
import { must, type YearCtx } from "./context";
import { zonedInstant } from "./time";

export type Row = Record<string, unknown>;

/** Сотрудник в объёме, нужном кадровым подчастям (с архивными: ушедшие тоже часть года). */
export interface PEmp {
  id: string;
  organization_id: string;
  full_name: string;
  employee_code: string | null;
  job_role: string;
  is_flex: boolean;
  user_id: string | null;
  employed_since: string | null;
  internship_started_on: string | null;
  employed_until: string | null;
  archived_at: string | null;
  weekly_hours: number | null;
  licence_country: string | null;
  health_insurance: string;
  employment_type: string;
}

export interface PeopleEnv {
  ctx: YearCtx;
  admin: SupabaseClient;
  orgId: string;
  /** Автор записей: владелец-сотрудник (аккаунт входа в витрину). */
  owner: string;
  /** Диспетчер: ведёт табель и часть отметок приёма. Нет входа — владелец. */
  dispatcher: string;
  dispatcherName: string;
  ownerName: string;
  /** Все сотрудники фирмы, включая ушедших; по табельному номеру. */
  emps: PEmp[];
  byCode(code: string): PEmp;
  /** Момент «дата + ЧЧ:ММ» по поясу фирмы, не позже «минуту назад». */
  at(date: string, hhmm: string): string;
  rows: Record<string, number>;
  notes: string[];
}

export const EMP_COLUMNS =
  "id, organization_id, full_name, employee_code, job_role, is_flex, user_id, employed_since, internship_started_on, employed_until, archived_at, weekly_hours, licence_country, health_insurance, employment_type";

export async function loadEmps(ctx: YearCtx): Promise<PEmp[]> {
  const data = (await must(
    ctx.admin.from("employees").select(EMP_COLUMNS).eq("organization_id", ctx.companyId).order("employee_code").limit(500),
    "people emps",
  )) as PEmp[];
  return data;
}

export function makeEnv(ctx: YearCtx, emps: PEmp[], rows: Record<string, number>, notes: string[]): PeopleEnv {
  const dispatcherEmp = emps.find((e) => e.employee_code === "B-01");
  const owner = ctx.ownerUserId;
  const env: PeopleEnv = {
    ctx,
    admin: ctx.admin,
    orgId: ctx.companyId,
    owner,
    dispatcher: (dispatcherEmp?.user_id as string | null) ?? owner,
    dispatcherName: dispatcherEmp?.full_name ?? "Büro",
    ownerName: emps.find((e) => e.user_id === owner)?.full_name ?? "Geschäftsführung",
    emps,
    byCode(code) {
      const e = env.emps.find((x) => x.employee_code === code);
      if (!e) throw new Error(`demo year people: сотрудника «${code}» нет в составе`);
      return e;
    },
    at: (date, hhmm) => ctx.past(zonedInstant(date, hhmm, ctx.timezone)),
    rows,
    notes,
  };
  return env;
}

export function bump(env: PeopleEnv, table: string, n: number): void {
  env.rows[table] = (env.rows[table] ?? 0) + n;
}

/** Вставка/обновление по id пачками: повторный запуск части не плодит дубли и не упирается в append-only. */
export async function upsertRows(
  env: PeopleEnv,
  table: string,
  rows: Row[],
  opts: { onConflict?: string; ignoreDuplicates?: boolean } = {},
): Promise<void> {
  for (let i = 0; i < rows.length; i += 400) {
    await must(
      env.admin
        .from(table)
        .upsert(rows.slice(i, i + 400), { onConflict: opts.onConflict ?? "id", ignoreDuplicates: opts.ignoreDuplicates ?? false })
        .select("id"),
      `${table} upsert`,
    );
  }
  bump(env, table, rows.length);
}

export function weekdayOf(iso: string): number {
  return new Date(`${iso}T12:00:00Z`).getUTCDay();
}

/** Ближайший будний день не раньше даты (сдвиг вперёд): отпуск не должен начинаться в воскресенье. */
export function toWorkday(iso: string): string {
  let d = iso;
  while ([0, 6].includes(weekdayOf(d))) d = addDaysIso(d, 1);
  return d;
}

/** Рабочие дни пн–пт между датами включительно. */
export function weekdaysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDaysIso(d, 1)) if (![0, 6].includes(weekdayOf(d))) out.push(d);
  return out;
}

/** Первый день месяца по «YYYY-MM-DD». */
export const monthStartOf = (iso: string): string => `${iso.slice(0, 7)}-01`;
