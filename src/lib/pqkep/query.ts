// src/lib/pqkep/query.ts — PQ-KEP evidence aggregation over fleet (M1) + personnel (M6).
import { createClient } from "@/lib/supabase/server";
import type { VehicleClass, EmploymentType } from "@/types/database";
import { ausweisValid } from "./calc";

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
