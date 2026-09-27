// src/lib/complaints/query.ts
import { createClient } from "@/lib/supabase/server";
import type { ReportDb } from "@/lib/reports/export-db-server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import type { Complaint } from "@/types/database";
import type { DateRange } from "@/lib/period";
import { isResolved, isOverdue } from "./calc";
import { recentWindowStart } from "./stats";

export type ComplaintListItem = Complaint & {
  /** Пусто, если водителя не указали — экран подставляет «Без водителя». */
  driverName: string;
  overdue: boolean;
  authorName: string;
};

export type DriverOption = { id: string; full_name: string };

function nowIso() {
  return new Date().toISOString();
}

async function loadDrivers(orgId: string, db?: ReportDb): Promise<Map<string, string>> {
  const supabase = db ?? (await createClient());
  const { data } = await supabase
    .from("employees")
    .select("id, full_name")
    .eq("organization_id", orgId);
  return new Map((data ?? []).map((d) => [d.id, d.full_name]));
}

export async function getComplaints(
  orgId: string,
  range?: DateRange | null,
  db?: ReportDb,
  opts: { strict?: boolean } = {},
): Promise<ComplaintListItem[]> {
  const supabase = db ?? (await createClient());
  // Жалобы и имена водителей независимы — одной волной, не ступенями.
  const [{ data, error }, drivers] = await Promise.all([
    readAll((from, to) => {
      let query = supabase
        .from("complaints")
        .select("*")
        .eq("organization_id", orgId)
        .order("occurred_on", { ascending: false })
        .order("id")
        .range(from, to);
      if (range) query = query.gte("occurred_on", range.from).lte("occurred_on", range.to);
      return query;
    }),
    loadDrivers(orgId, db),
  ]);
  // strict: экран списка и выгрузка. Сбой чтения там не должен выглядеть как
  // «Нет жалоб» или как неполный файл — пусть сработает граница ошибок.
  if (error && opts.strict) throw new Error(`complaints read failed: ${error.message}`);
  const authors = await authorNames(supabase, (data ?? []).map((c) => c.recorded_by));
  const now = nowIso();
  return ((data ?? []) as Complaint[]).map((c) => ({
    ...c,
    value: Number(c.value),
    driverName: c.driver_id ? (drivers.get(c.driver_id) ?? "") : "",
    overdue: isOverdue(c.updated_at, now, isResolved(c.internal_status)),
    authorName: authors.get(c.recorded_by) ?? "",
  }));
}

export async function getComplaint(orgId: string, id: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("complaints")
    .select("*")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  const c = data as Complaint;
  // Одно имя — одна строка, а не весь список сотрудников фирмы.
  const { data: driver } = c.driver_id
    ? await supabase
        .from("employees")
        .select("full_name")
        .eq("organization_id", orgId)
        .eq("id", c.driver_id)
        .maybeSingle()
    : { data: null };
  return {
    complaint: { ...c, value: Number(c.value) },
    driverName: driver?.full_name ?? "",
    overdue: isOverdue(c.updated_at, nowIso(), isResolved(c.internal_status)),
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

export async function getComplaintDrivers(orgId: string): Promise<DriverOption[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("employees")
    .select("id, full_name")
    .eq("organization_id", orgId)
    .eq("is_driver", true)
    .eq("is_active", true)
    .order("full_name");
  return (data ?? []) as DriverOption[];
}
