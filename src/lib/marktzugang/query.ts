// src/lib/marktzugang/query.ts — Marktzugang (§§ 4–6 PostG) evidence aggregation
// over fleet (M1) + personnel (M6). Единственный I/O-файл модуля.
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import type { VehicleClass, EmploymentType } from "@/types/database";
import { ausweisValid } from "./calc";
import { headcountOn } from "./headcount";
import type { HeadcountEmployee, Headcounts } from "./headcount";
import { isGueterkraftRequired } from "./nachweise";
import type {
  MaCompanyProfile,
  MaDocument,
  MaSubcontractor,
} from "@/types/database";

export type MarktzugangSummary = {
  vehicles: {
    total: number;
    underThreshold: number; // ≤3.5t (N1+M1)
    over: number; // >3.5t (N2+N3)
    byClass: Record<VehicleClass, number>;
  };
  employees: {
    total: number;
    byType: Record<EmploymentType, number>;
    list: { id: string; name: string; type: EmploymentType; isDriver: boolean; notes: string }[];
  };
  drivers: {
    total: number;
    withAusweis: number;
    missing: { id: string; name: string; reason: "missing" | "expired" }[];
  };
};

const EMPTY_CLASSES: Record<VehicleClass, number> = { N1: 0, N2: 0, N3: 0, M1: 0, other: 0 };
const EMPTY_TYPES: Record<EmploymentType, number> = {
  full_time: 0,
  part_time: 0,
  mini_job: 0,
  temporary: 0,
  lent_out: 0,
  borrowed: 0,
  managing_director: 0,
  unknown: 0,
};

export async function getMarktzugangSummary(orgId: string): Promise<MarktzugangSummary> {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);

  const summaryResults = await Promise.all([
    supabase
      .from("vehicles")
      .select("id, vehicle_class")
      .eq("organization_id", orgId)
      .eq("is_archived", false),
    supabase
      .from("employees")
      .select("id, full_name, employment_type, is_driver, notes, archived_at")
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .order("full_name"),
    readAll((from, to) =>
      supabase
        .from("employee_documents")
        .select("employee_id, expires_on")
        .eq("organization_id", orgId)
        .eq("doc_type", "ausweis")
        .order("id")
        .range(from, to),
    ),
  ]);
  for (const r of summaryResults) {
    if (r.error) throw new Error(r.error.message);
  }
  const [{ data: vehicles }, { data: employees }, { data: docs }] = summaryResults;

  // Vehicles by class.
  const byClass = { ...EMPTY_CLASSES };
  for (const v of vehicles ?? []) byClass[v.vehicle_class as VehicleClass]++;
  const underThreshold = byClass.N1 + byClass.M1;
  const over = byClass.N2 + byClass.N3;

  // Employees by type.
  const byType = { ...EMPTY_TYPES };
  for (const e of employees ?? []) byType[e.employment_type as EmploymentType]++;
  const employeeList = (employees ?? []).map((e) => ({
    id: e.id as string,
    name: e.full_name as string,
    type: e.employment_type as EmploymentType,
    isDriver: Boolean(e.is_driver),
    notes: (e.notes as string) ?? "",
  }));

  // Ausweis status per driver: a driver is OK if they hold at least one valid Ausweis.
  const validByEmployee = new Set<string>();
  const hasAnyByEmployee = new Set<string>();
  for (const d of docs ?? []) {
    hasAnyByEmployee.add(d.employee_id);
    if (ausweisValid(d.expires_on, today)) validByEmployee.add(d.employee_id);
  }
  const drivers = (employees ?? []).filter((e) => e.is_driver);
  const missing: MarktzugangSummary["drivers"]["missing"] = [];
  let withAusweis = 0;
  for (const d of drivers) {
    if (validByEmployee.has(d.id)) {
      withAusweis++;
    } else {
      missing.push({
        id: d.id,
        name: d.full_name,
        reason: hasAnyByEmployee.has(d.id) ? "expired" : "missing",
      });
    }
  }

  return {
    vehicles: { total: vehicles?.length ?? 0, underThreshold, over, byClass },
    employees: { total: employees?.length ?? 0, byType, list: employeeList },
    drivers: { total: drivers.length, withAusweis, missing },
  };
}

// ——— Marktzugang: профиль фирмы (Anbieterverzeichnis, § 6 PostG) ———

export async function getMaProfile(orgId: string): Promise<MaCompanyProfile | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_company_profiles")
    .select("*")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as MaCompanyProfile | null) ?? null;
}

// ——— Marktzugang: число занятых на дату (§ 6 Abs. 2 S. 2 PostG) ———

export type MaHeadcountData = {
  counts: Headcounts;
  /** Активные сотрудники без категории занятости — задача владельцу. */
  unknownCount: number;
};

export async function getMaHeadcount(orgId: string, today: string): Promise<MaHeadcountData> {
  const supabase = await createClient();

  // Явный limit: дефолтный кап supabase (1000) молча занизил бы численность;
  // 2000 с запасом покрывает KEP-фирму любого реального размера.
  // ВАЖНО: без фильтра archived_at — история нужна для прошлых лет. headcountOn
  // использует archived_at как запасную дату ухода для расчёта числа занятых НА
  // ДАТУ; если добавить сюда .is("archived_at", null), уволенные сотрудники
  // тихо выпадут из выборки и headcountOn больше не сможет учесть их для дат
  // до увольнения — расчёт молча сломается для прошлых периодов.
  const { data: employees, error } = await supabase
    .from("employees")
    .select("employment_type, employed_since, employed_until, archived_at")
    .eq("organization_id", orgId)
    .limit(2000);
  if (error) throw new Error(error.message);

  // Явный маппинг вместо каста: связь select-строки и HeadcountEmployee
  // проверяется здесь, а не держится на ручной синхронизации.
  const headcountEmployees: HeadcountEmployee[] = (employees ?? []).map((e) => ({
    employment_type: e.employment_type as EmploymentType,
    employed_since: (e.employed_since as string | null) ?? null,
    employed_until: (e.employed_until as string | null) ?? null,
    archived_at: (e.archived_at as string | null) ?? null,
  }));

  const counts = headcountOn(headcountEmployees, today);
  const unknownCount = (employees ?? []).filter(
    (e) => e.archived_at === null && e.employment_type === "unknown",
  ).length;

  return { counts, unknownCount };
}

// ——— Marktzugang: покрытие письменных уведомлений § 2a SchwarzArbG ———

/** Активные водители vs те, у кого есть ≥1 запись в employee_ausweis_notices
 * (append-only журнал вручений, миграция 070). Считаем именно пересечение с
 * текущими водителями, а не «сколько всего записей в журнале» — уволенный
 * водитель или сотрудник, переставший быть водителем, не должен искажать счётчик. */
export async function getAusweisNoticeCoverage(orgId: string): Promise<{ notified: number; drivers: number }> {
  const supabase = await createClient();
  const results = await Promise.all([
    supabase
      .from("employees")
      .select("id")
      .eq("organization_id", orgId)
      .eq("is_driver", true)
      .is("archived_at", null),
    supabase.from("employee_ausweis_notices").select("employee_id").eq("organization_id", orgId),
  ]);
  for (const r of results) {
    if (r.error) throw new Error(r.error.message);
  }
  const [{ data: drivers }, { data: notices }] = results;
  const notifiedIds = new Set((notices ?? []).map((n) => n.employee_id as string));
  const driverIds = (drivers ?? []).map((d) => d.id as string);
  const notified = driverIds.filter((id) => notifiedIds.has(id)).length;
  return { notified, drivers: driverIds.length };
}

// ——— Marktzugang: реестр Nachweise (справки фирмы, § 6 PostG) ———

export type MaNachweiseData = {
  /** Все записи организации, свежие первыми (issued_on desc, created_at desc). */
  documents: MaDocument[];
  gueterkraftRequired: boolean;
};

export async function getMaNachweise(orgId: string): Promise<MaNachweiseData> {
  const supabase = await createClient();
  const results = await Promise.all([
    supabase
      .from("ma_documents")
      .select("*")
      .eq("organization_id", orgId)
      .order("issued_on", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase.from("vehicles").select("vehicle_class").eq("organization_id", orgId).eq("is_archived", false),
  ] as const);
  for (const r of results) {
    if (r.error) throw new Error(r.error.message);
  }
  const [{ data: documents }, { data: vehicles }] = results;
  return {
    documents: (documents ?? []) as MaDocument[],
    gueterkraftRequired: isGueterkraftRequired(
      ((vehicles ?? []) as { vehicle_class: VehicleClass }[]).map((v) => v.vehicle_class),
    ),
  };
}

// ——— Marktzugang: субподрядчики — PostG обязывает проверять их надёжность ———

export async function getMaSubcontractors(orgId: string): Promise<MaSubcontractor[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_subcontractors")
    .select("*")
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .order("name");
  if (error) throw new Error(error.message);
  return (data ?? []) as MaSubcontractor[];
}
