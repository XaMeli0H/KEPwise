// src/lib/pqkep/query.ts — PQ-KEP evidence aggregation over fleet (M1) + personnel (M6).
import { createClient } from "@/lib/supabase/server";
import type { VehicleClass, EmploymentType } from "@/types/database";
import { ausweisValid } from "./calc";
import { annualAverageHeadcount, applyHeadcountOverrides } from "./headcount";
import type { HeadcountEmployee, YearHeadcounts } from "./headcount";
import { isGueterkraftRequired } from "./nachweise";
import type {
  PqCompanyProfile,
  PqDocument,
  PqRevenue,
  PqStatus,
  PqSubcontractor,
  PqSubcontractorRevenue,
} from "@/types/database";

export type PqKepSummary = {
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

export async function getPqKepSummary(orgId: string): Promise<PqKepSummary> {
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
    supabase
      .from("employee_documents")
      .select("employee_id, expires_on")
      .eq("organization_id", orgId)
      .eq("doc_type", "ausweis"),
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
  const missing: PqKepSummary["drivers"]["missing"] = [];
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

// ——— PQ-KEP v2: профиль и данные по годам (анкета: N-2, N-1, aktuell N) ———

export async function getPqProfile(orgId: string): Promise<PqCompanyProfile | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("pq_company_profiles")
    .select("*")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as PqCompanyProfile | null) ?? null;
}

export type PqYearData = {
  years: [number, number, number]; // [N-2, N-1, N]
  headcounts: Record<number, YearHeadcounts>; // после overrides
  computed: Record<number, YearHeadcounts>; // до overrides (placeholder в UI)
  overrides: Record<
    number,
    { category: EmploymentType; total_count: number | null; kep_count: number | null }[]
  >;
  revenues: Record<number, PqRevenue | null>;
  subcontractors: (PqSubcontractor & { revenues: Record<number, number | null> })[];
  unknownCount: number; // активные сотрудники без категории — задача владельцу
};

export async function getPqYearData(orgId: string): Promise<PqYearData> {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);
  const currentYear = Number(today.slice(0, 4));
  const years: [number, number, number] = [currentYear - 2, currentYear - 1, currentYear];

  const results = await Promise.all([
    // ВАЖНО: без фильтра archived_at — история нужна для прошлых лет.
    // Явный limit: дефолтный кап supabase (1000) молча занизил бы численность;
    // 2000 с запасом покрывает KEP-субподрядчика любого реального размера.
    supabase
      .from("employees")
      .select("employment_type, is_kep, employed_since, employed_until, archived_at")
      .eq("organization_id", orgId)
      .limit(2000),
    supabase.from("pq_headcount_overrides").select("*").eq("organization_id", orgId).in("year", years),
    supabase.from("pq_revenues").select("*").eq("organization_id", orgId).in("year", years),
    supabase
      .from("pq_subcontractors")
      .select("*")
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .order("name"),
    supabase.from("pq_subcontractor_revenues").select("*").eq("organization_id", orgId).in("year", years),
  ]);
  // Ошибку не глотаем: тихий сбой чтения превратился бы в «правдоподобные нули»
  // в официальной анкете — хуже честного падения страницы.
  for (const r of results) {
    if (r.error) throw new Error(r.error.message);
  }
  const [{ data: employees }, { data: overrides }, { data: revenues }, { data: subs }, { data: subRevenues }] =
    results;

  // Явный маппинг вместо каста: связь select-строки и HeadcountEmployee
  // проверяется здесь, а не держится на ручной синхронизации.
  const headcountEmployees: HeadcountEmployee[] = (employees ?? []).map((e) => ({
    employment_type: e.employment_type as EmploymentType,
    is_kep: Boolean(e.is_kep),
    employed_since: (e.employed_since as string | null) ?? null,
    employed_until: (e.employed_until as string | null) ?? null,
    archived_at: (e.archived_at as string | null) ?? null,
  }));

  const headcounts: PqYearData["headcounts"] = {};
  const computed: PqYearData["computed"] = {};
  const overridesByYear: PqYearData["overrides"] = {};
  for (const y of years) {
    const yearOverrides = (overrides ?? []).filter((o) => o.year === y);
    const base = annualAverageHeadcount(headcountEmployees, y, today);
    computed[y] = base;
    overridesByYear[y] = yearOverrides.map((o) => ({
      category: o.category as EmploymentType,
      total_count: o.total_count,
      kep_count: o.kep_count,
    }));
    headcounts[y] = applyHeadcountOverrides(base, overridesByYear[y]);
  }

  const revenuesByYear: PqYearData["revenues"] = {};
  for (const y of years) {
    revenuesByYear[y] =
      ((revenues ?? []).find((r) => r.year === y) as PqRevenue | undefined) ?? null;
  }

  const subcontractors = ((subs ?? []) as PqSubcontractor[]).map((s) => {
    const byYear: Record<number, number | null> = {};
    for (const y of years) {
      const row = (subRevenues ?? []).find(
        (r) => r.subcontractor_id === s.id && r.year === y,
      ) as PqSubcontractorRevenue | undefined;
      byYear[y] = row?.amount_cents ?? null;
    }
    return { ...s, revenues: byYear };
  });

  const unknownCount = (employees ?? []).filter(
    (e) => e.archived_at === null && e.employment_type === "unknown",
  ).length;

  return {
    years,
    headcounts,
    computed,
    overrides: overridesByYear,
    revenues: revenuesByYear,
    subcontractors,
    unknownCount,
  };
}

// ——— PQ-KEP v2: покрытие письменных уведомлений § 2a SchwarzArbG ———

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

// ——— PQ-KEP v2: реестр Nachweise (справки фирмы) ———

export type PqNachweiseData = {
  /** Все записи организации, свежие первыми (issued_on desc, created_at desc). */
  documents: PqDocument[];
  gueterkraftRequired: boolean;
  maStatus: PqStatus;
};

export async function getPqNachweise(orgId: string): Promise<PqNachweiseData> {
  const supabase = await createClient();
  const results = await Promise.all([
    supabase
      .from("pq_documents")
      .select("*")
      .eq("organization_id", orgId)
      .order("issued_on", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase.from("vehicles").select("vehicle_class").eq("organization_id", orgId).eq("is_archived", false),
    supabase.from("pq_company_profiles").select("pq_status").eq("organization_id", orgId).maybeSingle(),
  ] as const);
  for (const r of results) {
    if (r.error) throw new Error(r.error.message);
  }
  const [{ data: documents }, { data: vehicles }, { data: profile }] = results;
  return {
    documents: (documents ?? []) as PqDocument[],
    gueterkraftRequired: isGueterkraftRequired(
      ((vehicles ?? []) as { vehicle_class: VehicleClass }[]).map((v) => v.vehicle_class),
    ),
    maStatus: ((profile?.pq_status as PqStatus | undefined) ?? "none"),
  };
}
