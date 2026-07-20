// src/lib/pqkep/query.ts — PQ-KEP evidence aggregation over fleet (M1) + personnel (M6).
import { createClient } from "@/lib/supabase/server";
import type { VehicleClass, EmploymentType } from "@/types/database";
import { ausweisValid } from "./calc";
import { annualAverageHeadcount, applyHeadcountOverrides } from "./headcount";
import type { YearHeadcounts } from "./headcount";
import type {
  PqCompanyProfile,
  PqRevenue,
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

  const [{ data: vehicles }, { data: employees }, { data: docs }] = await Promise.all([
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
  const { data } = await supabase
    .from("pq_company_profiles")
    .select("*")
    .eq("organization_id", orgId)
    .maybeSingle();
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

  const [
    { data: employees },
    { data: overrides },
    { data: revenues },
    { data: subs },
    { data: subRevenues },
  ] = await Promise.all([
    // ВАЖНО: без фильтра archived_at — история нужна для прошлых лет.
    supabase
      .from("employees")
      .select("employment_type, is_kep, employed_since, employed_until, archived_at")
      .eq("organization_id", orgId),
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

  const headcounts: PqYearData["headcounts"] = {};
  const computed: PqYearData["computed"] = {};
  const overridesByYear: PqYearData["overrides"] = {};
  for (const y of years) {
    const yearOverrides = (overrides ?? []).filter((o) => o.year === y);
    const base = annualAverageHeadcount(
      (employees ?? []) as Parameters<typeof annualAverageHeadcount>[0],
      y,
      today,
    );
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
