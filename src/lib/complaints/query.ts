// src/lib/complaints/query.ts
import { createClient } from "@/lib/supabase/server";
import type { ReportDb } from "@/lib/reports/export-db-server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import type { Complaint } from "@/types/database";
import type { DateRange } from "@/lib/period";
import { todayIn } from "@/lib/i18n/datetime";
import { deadlineState } from "./deadline";
import { getComplaintPeople, getComplaintPeopleNames } from "./people-server";
import { recentWindowStart } from "./stats";

export type ComplaintListItem = Complaint & {
  /** Пусто, если водителя не указали — экран подставляет «Без водителя». */
  driverName: string;
  /** Состояние срока ответа GLS (3 рабочих дня). */
  deadline: ReturnType<typeof deadlineState>;
  /** Тур с бумаги (`gls_tour_no`). */
  tourNumber: string;
  authorName: string;
};

/** Контекст срока: праздники и пояс фирмы. Без него — Берлин и без праздников. */
export type DeadlineCtx = { holidays?: Parameters<typeof deadlineState>[3]; timeZone?: string | null };

export type DriverOption = { id: string; full_name: string };

export async function getComplaints(
  orgId: string,
  range?: DateRange | null,
  db?: ReportDb,
  opts: { strict?: boolean } & DeadlineCtx = {},
): Promise<ComplaintListItem[]> {
  const supabase = db ?? (await createClient());
  const { data, error } = await readAll((from, to) => {
    let query = supabase
      .from("complaints")
      .select("*")
      .eq("organization_id", orgId)
      .order("occurred_on", { ascending: false })
      .order("id")
      .range(from, to);
    if (range) query = query.gte("occurred_on", range.from).lte("occurred_on", range.to);
    return query;
  });
  // strict: экран списка и выгрузка. Сбой чтения там не должен выглядеть как
  // «Нет жалоб» или как неполный файл — пусть сработает граница ошибок.
  if (error && opts.strict) throw new Error(`complaints read failed: ${error.message}`);
  const rows = (data ?? []) as Complaint[];
  // Имена — функцией базы (claims не читает employees). Сбой вне strict — пустые имена.
  const [drivers, authors] = await Promise.all([
    getComplaintPeopleNames(orgId, rows.map((c) => c.driver_id ?? ""), supabase).catch((e) => {
      if (opts.strict) throw e;
      return new Map<string, string>();
    }),
    authorNames(supabase, rows.map((c) => c.recorded_by)),
  ]);
  const tz = opts.timeZone ?? "Europe/Berlin";
  const today = todayIn(tz);
  const now = new Date();
  const holidays = opts.holidays ?? new Map();
  return rows.map((c) => ({
    ...c,
    value: Number(c.value),
    driverName: c.driver_id ? (drivers.get(c.driver_id) ?? "") : "",
    deadline: deadlineState(c, now, today, holidays, tz),
    tourNumber: c.gls_tour_no ?? "",
    authorName: authors.get(c.recorded_by) ?? "",
  }));
}

export async function getComplaint(orgId: string, id: string, ctx: DeadlineCtx = {}) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("complaints")
    .select("*")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  const c = data as Complaint;
  // Одно имя — через функцию базы, а не весь список сотрудников фирмы.
  const names = c.driver_id ? await getComplaintPeopleNames(orgId, [c.driver_id], supabase) : new Map<string, string>();
  const tz = ctx.timeZone ?? "Europe/Berlin";
  return {
    complaint: { ...c, value: Number(c.value) },
    driverName: c.driver_id ? (names.get(c.driver_id) ?? "") : "",
    deadline: deadlineState(c, new Date(), todayIn(tz), ctx.holidays ?? new Map(), tz),
  };
}

/**
 * Номера посылок за последние N дней — для предупреждения о дублях.
 * Граница окна — по календарю фирмы (`today` = todayIn(tz)), не по UTC; чтение
 * постранично: за 90 дней у большой фирмы жалоб бывает больше тысячи.
 */
export async function getRecentParcelNumbers(
  orgId: string,
  today: string,
  days = 90,
): Promise<Set<string>> {
  const supabase = await createClient();
  const since = recentWindowStart(today, days);
  const { data } = await readAll((from, to) =>
    supabase
      .from("complaints")
      .select("id, parcel_number")
      .eq("organization_id", orgId)
      .gte("occurred_on", since)
      .neq("parcel_number", "")
      .order("id")
      .range(from, to),
  );
  return new Set((data ?? []).map((r) => r.parcel_number));
}

/** Доп. посылки жалобы (основная — `complaints.parcel_number`); на жалобу их ≤ 50. */
export async function getComplaintExtraParcels(orgId: string, complaintId: string): Promise<string[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("complaint_parcels")
    .select("parcel_number")
    .eq("organization_id", orgId)
    .eq("complaint_id", complaintId)
    .order("created_at")
    .limit(200);
  if (error) throw new Error(`complaint_parcels read failed: ${error.message}`);
  return ((data ?? []) as { parcel_number: string }[]).map((r) => r.parcel_number);
}

/** Доп. посылки всех жалоб организации одним проходом (выгрузка): complaint_id → номера. */
export async function getAllExtraParcels(orgId: string, db?: ReportDb): Promise<Map<string, string[]>> {
  const supabase = db ?? (await createClient());
  const { data, error } = await readAll((from, to) =>
    supabase
      .from("complaint_parcels")
      .select("complaint_id, parcel_number")
      .eq("organization_id", orgId)
      .order("created_at")
      .order("id")
      .range(from, to),
  );
  if (error) throw new Error(`complaint_parcels read failed: ${error.message}`);
  const out = new Map<string, string[]>();
  for (const r of (data ?? []) as { complaint_id: string; parcel_number: string }[]) {
    out.set(r.complaint_id, [...(out.get(r.complaint_id) ?? []), r.parcel_number]);
  }
  return out;
}

/** Водители для ручного выбора на дату `on` — в прежнем виде {id, full_name} для форм. */
export async function getComplaintDriverOptions(orgId: string, on: string): Promise<DriverOption[]> {
  const people = await getComplaintPeople(orgId, on);
  return people.filter((p) => p.is_active).map((p) => ({ id: p.id, full_name: p.full_name }));
}

export { getComplaintPeople };
