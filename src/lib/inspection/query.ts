// src/lib/inspection/query.ts
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import type { VehicleInspection } from "@/types/database";
import { isInspectionDue, nextInspectionDue, INSPECTION_INTERVAL_MONTHS } from "./calc";

export type VehicleInspectionRow = VehicleInspection & {
  /** Кто ВНЁС запись об обходе. */
  authorName: string;
  /**
   * Кто отвечал за машину на дату обхода (закрепление, действовавшее в тот
   * день, иначе последнее известное до него). `null` — машина не была
   * закреплена ни за кем и раньше тоже. Это другой человек, чем `authorName`:
   * обход нередко проводит механик или руководитель, а отвечает за машину
   * водитель.
   */
  responsibleName: string | null;
};

export type InspectionRow = {
  vehicleId: string;
  fleetNumber: string;
  plateNumber: string;
  make: string;
  model: string;
  driverName: string | null;
  lastInspectedOn: string | null;
  condition: number | null;
  odometer: number | null;
  due: boolean;
  nextDue: string | null;
  // Дней до обхода: null = осмотров не было (нужен сейчас); ≤0 = просрочен.
  daysUntil: number | null;
};

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/** По одному ряду на активное авто: последний осмотр + признак «нужен обход». */
export async function getInspectionOverview(orgId: string): Promise<InspectionRow[]> {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);

  const [{ data: vehicles }, { data: inspections }, { data: employees }, { data: org }] =
    await Promise.all([
      supabase
        .from("vehicles")
        .select("id, fleet_number, plate_number, make, model, assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .order("fleet_number"),
      supabase
        .from("vehicle_inspections")
        .select("vehicle_id, inspected_on, condition, odometer")
        .eq("organization_id", orgId)
        .order("inspected_on", { ascending: false }),
      supabase.from("employees").select("id, full_name").eq("organization_id", orgId),
      supabase
        .from("organizations")
        .select("inspection_interval_months")
        .eq("id", orgId)
        .maybeSingle(),
    ]);
  const interval = org?.inspection_interval_months ?? INSPECTION_INTERVAL_MONTHS;
  // Номера теперь числовые (миграция 063) — сортируем численно, не по алфавиту.
  (vehicles ?? []).sort((a, b) => compareFleetNumbers(a.fleet_number as string, b.fleet_number as string));

  // Последний осмотр на авто (список уже отсортирован по дате убыв.).
  const latest = new Map<string, { inspected_on: string; condition: number | null; odometer: number | null }>();
  for (const i of inspections ?? []) {
    if (!latest.has(i.vehicle_id)) {
      latest.set(i.vehicle_id, {
        inspected_on: i.inspected_on,
        condition: i.condition,
        odometer: i.odometer,
      });
    }
  }
  const nameById = new Map((employees ?? []).map((e) => [e.id, e.full_name]));

  return (vehicles ?? []).map((v) => {
    const l = latest.get(v.id) ?? null;
    const last = l?.inspected_on ?? null;
    const nextDue = nextInspectionDue(last, interval);
    return {
      vehicleId: v.id,
      fleetNumber: v.fleet_number,
      plateNumber: v.plate_number,
      make: v.make,
      model: v.model,
      driverName: v.assigned_employee_id ? nameById.get(v.assigned_employee_id) ?? null : null,
      lastInspectedOn: last,
      condition: l?.condition ?? null,
      odometer: l?.odometer ?? null,
      due: isInspectionDue(last, today, interval),
      nextDue,
      daysUntil: nextDue ? daysBetween(today, nextDue) : null,
    };
  });
}

/**
 * Кто отвечал за машину на дату обхода.
 *
 * Берём НЕ текущего водителя машины: он меняется, и тогда прошлые обходы задним
 * числом переезжали бы на нового человека — а история обходов печатается в досье
 * машины, то есть это доказательный документ.
 *
 * Правило: закрепление, действовавшее в этот день; если на ту дату записи нет —
 * последнее известное ДО неё (решение владельца 19.09: показывать последнего
 * известного, а не пустоту). Строки, заведённые переносом данных, дату начала
 * имеют условную, поэтому сравнение идёт по календарному дню, а не по времени.
 */
export function responsibleOn(
  assignments: { employee_id: string; assigned_at: string; released_at: string | null }[],
  day: string,
): string | null {
  let current: { employee_id: string; assigned_at: string } | null = null;
  let lastBefore: { employee_id: string; assigned_at: string } | null = null;

  for (const a of assignments) {
    const from = a.assigned_at.slice(0, 10);
    if (from > day) continue;
    const to = a.released_at ? a.released_at.slice(0, 10) : null;
    if (to === null || to >= day) {
      // Действовало в этот день. Если таких несколько (перекрытие в данных),
      // берём то, что началось позже: оно ближе к дню обхода.
      if (!current || a.assigned_at > current.assigned_at) current = a;
    } else if (!lastBefore || a.assigned_at > lastBefore.assigned_at) {
      lastBefore = a;
    }
  }
  return (current ?? lastBefore)?.employee_id ?? null;
}

/** История осмотров одного авто (новые сверху). */
export async function getVehicleInspections(
  orgId: string,
  vehicleId: string,
): Promise<VehicleInspectionRow[]> {
  const supabase = await createClient();
  const [inspections, assignments] = await Promise.all([
    readAll((from, to) =>
      supabase.from("vehicle_inspections")
        .select("*")
        .eq("organization_id", orgId)
        .eq("vehicle_id", vehicleId)
        .order("inspected_on", { ascending: false }).range(from, to),
    ),
    // История закреплений растёт вместе с машиной — читаем полностью, иначе
    // у давно работающей машины потерялись бы ранние периоды.
    readAll<{ employee_id: string; assigned_at: string; released_at: string | null }>((from, to) =>
      supabase.from("vehicle_assignments")
        .select("employee_id, assigned_at, released_at")
        .eq("organization_id", orgId)
        .eq("vehicle_id", vehicleId)
        .order("assigned_at")
        .order("id")
        .range(from, to),
    ),
  ]);

  const rows = (inspections.data as VehicleInspection[]) ?? [];
  const periods = assignments.data;

  // Имена — одним запросом на всех, а не по обходу: у машины за годы набегают
  // десятки обходов, и запрос на строку превратил бы экран в лестницу.
  const needed = [...new Set(rows.map((r) => responsibleOn(periods, r.inspected_on)).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (needed.length > 0) {
    const { data: people } = await supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
      .in("id", needed);
    for (const p of people ?? []) names.set(p.id as string, p.full_name as string);
  }

  const authors = await authorNames(supabase, rows.map((r) => r.inspected_by));
  return rows.map((r) => {
    const responsibleId = responsibleOn(periods, r.inspected_on);
    return {
      ...r,
      authorName: authors.get(r.inspected_by ?? "") ?? "",
      responsibleName: responsibleId ? (names.get(responsibleId) ?? null) : null,
    };
  });
}
