// src/lib/complaints/people-server.ts — водители и туры жалоб через функции базы (258).
// Роль claims не читает employees/tours напрямую: людей, туры и доводы отдают
// definer-функции, сами проверяющие право claims. Без права они возвращают пустоту.
import { createClient } from "@/lib/supabase/server";
import type { ReportDb } from "@/lib/reports/export-db-server";
import type { getSessionContext } from "@/lib/auth/session";

type SessionContext = NonNullable<Awaited<ReturnType<typeof getSessionContext>>>;
import { holidaysBetween, resolveFederalState, type HolidayKey } from "@/lib/scheduling/holidays";
import { todayIn, dateIn } from "@/lib/i18n/datetime";
import { nameRefKeys } from "@/lib/import/name-keys";
import {
  resolveComplaintDriver,
  type DriverResolution,
  type EvidenceRow,
} from "./driver-resolve";

export type ComplaintPerson = {
  id: string;
  full_name: string;
  is_active: boolean;
  /** null — у человека нет периодов занятости (импорт без документов). */
  worked_on_date: boolean | null;
};

export type ComplaintTour = { id: string; tour_number: string; is_archived: boolean };

function fail(what: string, message: string): never {
  throw new Error(`${what} failed: ${message}`);
}

export async function getComplaintPeople(orgId: string, on: string, db?: ReportDb): Promise<ComplaintPerson[]> {
  const supabase = db ?? (await createClient());
  const { data, error } = await supabase.rpc("complaint_people", { p_org: orgId, p_on: on });
  if (error) fail("complaint_people", error.message);
  return (data ?? []) as ComplaintPerson[];
}

export async function getComplaintPeopleNames(
  orgId: string,
  ids: string[],
  db?: ReportDb,
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const supabase = db ?? (await createClient());
  const { data, error } = await supabase.rpc("complaint_people_names", { p_org: orgId, p_ids: unique });
  if (error) fail("complaint_people_names", error.message);
  return new Map(((data ?? []) as { id: string; full_name: string }[]).map((r) => [r.id, r.full_name]));
}

/**
 * Имена водителей для выгрузки под служебным ключом (право «Отчёты» без claims). Функция
 * `complaint_people_names` спрашивает право у вошедшего (`verified_uid()`), а у служебного
 * ключа его нет — она молча отдала бы ноль строк, и в файле были бы пустые водители.
 * Выгрузка уже авторизована гардом `beginReportExport`; здесь читаем `employees` тем же
 * клиентом, но только в локациях компании (`orgIds` — из сессии, не из запроса) и только
 * по id, на которые ссылаются жалобы.
 */
export async function getEmployeeNamesDirect(
  db: ReportDb,
  orgIds: readonly string[],
  ids: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const out = new Map<string, string>();
  if (unique.length === 0 || orgIds.length === 0) return out;
  // Значений в одном `in(...)` не больше сотни: длинный список не влезает в адрес запроса.
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await db
      .from("employees")
      .select("id, full_name")
      .in("organization_id", [...orgIds])
      .in("id", unique.slice(i, i + 100))
      .order("id")
      .range(0, 999);
    if (error) fail("employees names", error.message);
    for (const r of (data ?? []) as { id: string; full_name: string }[]) out.set(r.id, r.full_name);
  }
  return out;
}

export async function getComplaintTours(orgId: string, db?: ReportDb): Promise<ComplaintTour[]> {
  const supabase = db ?? (await createClient());
  const { data, error } = await supabase.rpc("complaint_tours", { p_org: orgId });
  if (error) fail("complaint_tours", error.message);
  return (data ?? []) as ComplaintTour[];
}

/**
 * Праздники текущей организации на годы текущий−1…текущий+1. Земля — своя у депо,
 * иначе компании. `stateMissing` — земли нет нигде: праздников не знаем, срок
 * считается без них (экран предупреждает).
 */
export async function orgHolidays(
  session: SessionContext,
): Promise<{ holidays: Map<string, HolidayKey>; stateMissing: boolean }> {
  const org = session.organization;
  const depot = session.depots.find((d) => d.id === org?.id) ?? null;
  const state = resolveFederalState(depot ?? org, session.company);
  const year = Number(todayIn(org?.timezone).slice(0, 4));
  return { holidays: holidaysBetween(year - 1, year + 1, state), stateMissing: state === null };
}

export async function resolveDriverServer(
  orgId: string,
  input: { deliveredAt?: string | null; receivedOn: string; tourNumbers: string[]; clientName?: string },
  timeZone: string,
  db?: ReportDb,
): Promise<DriverResolution> {
  const supabase = db ?? (await createClient());
  const byReceivedDate = !input.deliveredAt;
  const on = input.deliveredAt ? dateIn(input.deliveredAt, timeZone) : input.receivedOn;
  const tourNumbers = [...new Set(input.tourNumbers.map((n) => n.trim()).filter(Boolean))];

  const [people, evidenceRes] = await Promise.all([
    getComplaintPeople(orgId, on, supabase),
    tourNumbers.length
      ? supabase.rpc("complaint_driver_evidence", { p_org: orgId, p_on: on, p_tour_numbers: tourNumbers })
      : Promise.resolve({ data: [] as unknown[], error: null }),
  ]);
  if (evidenceRes.error) fail("complaint_driver_evidence", evidenceRes.error.message);

  const nameIndex = new Map<string, string[]>();
  const peopleMap = new Map<string, { fullName: string; isActive: boolean }>();
  for (const p of people) {
    peopleMap.set(p.id, { fullName: p.full_name, isActive: p.is_active });
    for (const k of nameRefKeys(p.full_name)) nameIndex.set(k, [...(nameIndex.get(k) ?? []), p.id]);
  }

  return resolveComplaintDriver({
    on,
    byReceivedDate,
    clientName: input.clientName,
    nameIndex,
    people: peopleMap,
    evidence: (evidenceRes.data ?? []) as EvidenceRow[],
    timeZone,
  });
}
