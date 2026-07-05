// Чистая разметка дублей: кандидаты импорта против уже существующих данных
// организации. Дубль показывается в предпросмотре бейджем и исключается из
// записи. Без I/O — карты/множества готовит вызывающий код (роут).

import type { AnalyzeResult } from "./schema";

export const normRef = (s: string) => s.toUpperCase().replace(/\s+/g, "");

export interface ExistingData {
  /** norm(fleet_number) и norm(plate_number) существующих машин. */
  vehicleRefs: Set<string>;
  /** norm(plate/fleet) → vehicle id (для топлива и повреждений). */
  vehicleIdByRef: Map<string, string>;
  /** norm(full_name) и norm(employee_code) существующих сотрудников. */
  employeeRefs: Set<string>;
  /** norm(имя/код) → employee id (для отпусков). */
  employeeIdByRef: Map<string, string>;
  /** `${vehicleId}:${YYYY-MM-01}` существующих записей топлива. */
  fuelMonths: Set<string>;
  /** `${employeeId}:${starts_on}` существующих отпусков. */
  leaveKeys: Set<string>;
  /** `${vehicleId}:${norm(описание)}` открытых меток повреждений. */
  damageKeys: Set<string>;
}

/** Помечает кандидатов `duplicate: true`; в остальном результат не меняется. */
export function markDuplicates(result: AnalyzeResult, existing: ExistingData): AnalyzeResult {
  const seenVehicles = new Set<string>();
  const vehicles = result.vehicles.map((r) => {
    const ref = normRef(r.fleet_number || r.plate_number || "");
    const dup = Boolean(ref && (existing.vehicleRefs.has(ref) || seenVehicles.has(ref)));
    if (ref) seenVehicles.add(ref);
    return dup ? { ...r, duplicate: true } : r;
  });

  const seenEmployees = new Set<string>();
  const employees = result.employees.map((r) => {
    const ref = normRef(r.full_name || "");
    const dup = Boolean(ref && (existing.employeeRefs.has(ref) || seenEmployees.has(ref)));
    if (ref) seenEmployees.add(ref);
    return dup ? { ...r, duplicate: true } : r;
  });

  const fuel = result.fuel.map((r) => {
    const vid = r.vehicle_ref ? existing.vehicleIdByRef.get(normRef(r.vehicle_ref)) : undefined;
    const dup = Boolean(
      vid && r.period_month && existing.fuelMonths.has(`${vid}:${r.period_month.slice(0, 7)}-01`),
    );
    return dup ? { ...r, duplicate: true } : r;
  });

  const leaves = result.leaves.map((r) => {
    const eid = r.employee_ref ? existing.employeeIdByRef.get(normRef(r.employee_ref)) : undefined;
    const dup = Boolean(eid && r.starts_on && existing.leaveKeys.has(`${eid}:${r.starts_on}`));
    return dup ? { ...r, duplicate: true } : r;
  });

  const damages = result.damages.map((r) => {
    const vid = r.vehicle_ref ? existing.vehicleIdByRef.get(normRef(r.vehicle_ref)) : undefined;
    const dup = Boolean(
      vid && r.description && existing.damageKeys.has(`${vid}:${normRef(r.description)}`),
    );
    return dup ? { ...r, duplicate: true } : r;
  });

  return { ...result, vehicles, employees, fuel, leaves, damages };
}
