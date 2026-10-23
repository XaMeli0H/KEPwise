// src/lib/fuel-audit/company-labels.ts — подписи машин, водителей и карт из других локаций компании.
//
// Топливо одно на фирму (230): заправки лежат в голове, а машина, водитель и карта, к которым
// их привязал резолвер, живут в своих локациях. RLS отдаёт встраивание `vehicle:vehicles(...)`
// только из локаций, где человек состоит, — у человека депо в строке машины соседнего депо
// стояло бы «—» вместо госномера, в находках аудита пустая машина, в выгрузке пустая карта.
//
// Недостающие подписи дочитываем функцией 201/230 `fuel_company_labels`: право «Топливо» в
// компании (или сервисный ключ выгрузки), uuid только те, на которые ссылаются заправки или
// находки фирмы, поля только подписи. `orgId` — любая локация компании: функция сама находит
// голову. Локации, где человек состоит, по-прежнему читаются встраиванием и RLS — функция
// нужна лишь там, где встраивание пришло пустым.
import type { createClient } from "@/lib/supabase/server";

type Db = Pick<Awaited<ReturnType<typeof createClient>>, "rpc">;

/** Функция отдаёт и номер по программе, но подпись — только госномер (23.10). */
export type CompanyVehicleLabel = { id: string; plate_number: string };
export type CompanyEmployeeLabel = { id: string; full_name: string; archive_reason: string | null };
export type CompanyCardLabel = { id: string; card_number: string; label: string };
export type CompanyLabels = {
  vehicles: Map<string, CompanyVehicleLabel>;
  employees: Map<string, CompanyEmployeeLabel>;
  cards: Map<string, CompanyCardLabel>;
};

/** Функция принимает до 2000 uuid каждого вида — больше за один экран не бывает. */
const MAX_IDS = 2000;

const EMPTY = (): CompanyLabels => ({ vehicles: new Map(), employees: new Map(), cards: new Map() });

function uniq(ids: readonly (string | null | undefined)[]): string[] {
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))].slice(0, MAX_IDS);
}

/** Ответ функции → словари. Не тот вид — пустые словари: подпись это не данные, а вид. */
export function parseCompanyLabels(raw: unknown): CompanyLabels {
  const out = EMPTY();
  const obj = raw as { vehicles?: unknown; employees?: unknown; cards?: unknown } | null;
  if (!obj || typeof obj !== "object") return out;
  for (const v of Array.isArray(obj.vehicles) ? (obj.vehicles as CompanyVehicleLabel[]) : []) out.vehicles.set(v.id, v);
  for (const e of Array.isArray(obj.employees) ? (obj.employees as CompanyEmployeeLabel[]) : []) out.employees.set(e.id, e);
  for (const c of Array.isArray(obj.cards) ? (obj.cards as CompanyCardLabel[]) : []) out.cards.set(c.id, c);
  return out;
}

/**
 * Подписи по uuid. Пустой запрос — без обращения к базе. Ошибку не роняем наружу: пустая
 * подпись — это «—» на экране, а не упавшая страница, но в логе след остаётся.
 */
export async function companyLabels(
  db: Db,
  orgId: string,
  ids: { vehicles?: readonly (string | null | undefined)[]; employees?: readonly (string | null | undefined)[]; cards?: readonly (string | null | undefined)[] },
): Promise<CompanyLabels> {
  const vehicles = uniq(ids.vehicles ?? []);
  const employees = uniq(ids.employees ?? []);
  const cards = uniq(ids.cards ?? []);
  if (vehicles.length === 0 && employees.length === 0 && cards.length === 0) return EMPTY();
  const { data, error } = await db.rpc("fuel_company_labels", {
    p_org: orgId,
    p_vehicles: vehicles,
    p_employees: employees,
    p_cards: cards,
  });
  if (error) {
    console.error("[fuel-audit] company labels:", error.message);
    return EMPTY();
  }
  return parseCompanyLabels(data);
}

type LabelledRow = {
  vehicle_id: string | null;
  employee_id: string | null;
  vehicle: { plate_number: string } | null;
  employee: { full_name: string } | null;
};

/** Какие uuid строк остались без подписи после встраивания (машина, водитель из депо). */
export function missingLabelIds(rows: readonly Partial<LabelledRow>[]): { vehicles: string[]; employees: string[] } {
  const vehicles = rows.filter((r) => r.vehicle_id && !r.vehicle).map((r) => r.vehicle_id as string);
  const employees = rows.filter((r) => r.employee_id && !r.employee).map((r) => r.employee_id as string);
  return { vehicles: uniq(vehicles), employees: uniq(employees) };
}

/** Подставляет недостающие подписи; встроенные RLS не трогает. */
export function applyLabels<T extends Partial<LabelledRow>>(rows: T[], labels: CompanyLabels): T[] {
  return rows.map((r) => {
    const vehicle = !r.vehicle && r.vehicle_id ? labels.vehicles.get(r.vehicle_id) : undefined;
    const employee = !r.employee && r.employee_id ? labels.employees.get(r.employee_id) : undefined;
    if (!vehicle && !employee) return r;
    return {
      ...r,
      ...(vehicle ? { vehicle: { plate_number: vehicle.plate_number } } : {}),
      ...(employee ? { employee: { full_name: employee.full_name } } : {}),
    };
  });
}

/** Встраивание пришло пустым у части строк — дочитать и подставить. Иначе строки как есть. */
export async function withCompanyLabels<T extends Partial<LabelledRow>>(db: Db, orgId: string, rows: T[]): Promise<T[]> {
  const missing = missingLabelIds(rows);
  if (missing.vehicles.length === 0 && missing.employees.length === 0) return rows;
  return applyLabels(rows, await companyLabels(db, orgId, missing));
}
