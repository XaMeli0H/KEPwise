// src/lib/dfz/read-server.ts — чтение Digitaler Fahrzeugschein (283) для страниц.
// Только сервер. Права — RLS (`fleet` view): вызывающий показывает блок лишь при праве,
// иначе ноль строк соврёт «нет». Журнал — растущая таблица, читается только через readAll.
import "server-only";

import type { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { currentCopies, type DfzCopy } from "./copies";
import type { DfzState, VehicleDfz, VehicleDfzEvent } from "@/types/database";

type Db = Awaited<ReturnType<typeof createClient>>;

export type DfzListRow = {
  vehicleId: string;
  plate: string;
  organizationId: string;
  state: DfzState | "none";
  qrIssuedOn: string | null;
  activatedOn: string | null;
  assignedEmployee: { id: string; name: string } | null;
  copies: DfzCopy[];
};

export type EmployeeDfzCopy = DfzCopy & { vehicleId: string; plate: string; organizationId: string };

function groupByVehicle(events: readonly VehicleDfzEvent[]): Map<string, VehicleDfzEvent[]> {
  const by = new Map<string, VehicleDfzEvent[]>();
  for (const e of events) {
    const list = by.get(e.vehicle_id);
    if (list) list.push(e);
    else by.set(e.vehicle_id, [e]);
  }
  return by;
}

/** Блок карточки машины: состояние, весь журнал (с отменёнными — для истории), текущие копии
 *  и `holderDefault` — телефон, записанный у фирмы последним: цифровые документы фирмы
 *  обычно на одном телефоне, и форма «QR-код получен» подставляет его сама (владелец 09.11). */
export async function getVehicleDfz(
  supabase: Db,
  orgId: string,
  vehicleId: string,
): Promise<{ row: VehicleDfz | null; events: VehicleDfzEvent[]; copies: DfzCopy[]; holderDefault: string }> {
  const [rowRes, eventsRes, lastRes] = await Promise.all([
    supabase.from("vehicle_dfz").select("*").eq("organization_id", orgId).eq("vehicle_id", vehicleId).maybeSingle(),
    readAll<VehicleDfzEvent>((from, to) =>
      supabase
        .from("vehicle_dfz_events")
        .select("*")
        .eq("organization_id", orgId)
        .eq("vehicle_id", vehicleId)
        .order("occurred_on")
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    supabase
      .from("vehicle_dfz")
      .select("holder_note")
      .eq("organization_id", orgId)
      .neq("holder_note", "")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (rowRes.error) throw new Error(`[dfz] vehicle_dfz read: ${rowRes.error.message}`);
  if (eventsRes.error) throw new Error(`[dfz] events read: ${eventsRes.error.message}`);
  if (lastRes.error) throw new Error(`[dfz] last holder read: ${lastRes.error.message}`);
  const events = eventsRes.data;
  return {
    row: (rowRes.data as VehicleDfz | null) ?? null,
    events,
    copies: currentCopies(events),
    holderDefault: (lastRes.data as { holder_note: string } | null)?.holder_note ?? "",
  };
}

/** Блок карточки сотрудника: машины, где у человека копия (ждёт / подтверждена / без приложения). */
export async function getEmployeeDfzCopies(
  supabase: Db,
  orgIds: string[],
  employeeId: string,
): Promise<EmployeeDfzCopy[]> {
  if (!orgIds.length) return [];
  const { data: events, error } = await readAll<VehicleDfzEvent>((from, to) =>
    supabase
      .from("vehicle_dfz_events")
      .select("*")
      .in("organization_id", orgIds)
      .eq("employee_id", employeeId)
      .order("occurred_on")
      .order("created_at")
      .order("id")
      .range(from, to),
  );
  if (error) throw new Error(`[dfz] employee events read: ${error.message}`);
  const byVehicle = groupByVehicle(events);
  const held: { vehicleId: string; organizationId: string; copy: DfzCopy }[] = [];
  for (const [vehicleId, list] of byVehicle) {
    const copy = currentCopies(list).find((c) => c.employeeId === employeeId);
    if (copy) held.push({ vehicleId, organizationId: list[list.length - 1].organization_id, copy });
  }
  if (!held.length) return [];
  const { data: vehicles, error: vErr } = await supabase
    .from("vehicles")
    .select("id, plate_number, organization_id")
    .in("organization_id", orgIds)
    .in("id", held.map((h) => h.vehicleId));
  if (vErr) throw new Error(`[dfz] vehicles read: ${vErr.message}`);
  const vmap = new Map(
    ((vehicles ?? []) as { id: string; plate_number: string; organization_id: string }[]).map((v) => [v.id, v]),
  );
  return held
    .map((h) => {
      const v = vmap.get(h.vehicleId);
      return {
        ...h.copy,
        vehicleId: h.vehicleId,
        plate: v?.plate_number ?? "",
        organizationId: v?.organization_id ?? h.organizationId,
      };
    })
    .sort((a, b) => a.plate.localeCompare(b.plate));
}

/** Список /fleet/dfz: строка на каждую неархивную машину области; без строки DFZ — "none". */
export async function listOrgDfz(supabase: Db, orgIds: string[]): Promise<DfzListRow[]> {
  if (!orgIds.length) return [];
  const [vehiclesRes, statesRes, eventsRes, employeesRes] = await Promise.all([
    readAll<{ id: string; plate_number: string; organization_id: string; assigned_employee_id: string | null }>(
      (from, to) =>
        supabase
          .from("vehicles")
          .select("id, plate_number, organization_id, assigned_employee_id")
          .in("organization_id", orgIds)
          .eq("is_archived", false)
          .order("plate_number")
          .order("id")
          .range(from, to),
    ),
    readAll<VehicleDfz>((from, to) =>
      supabase.from("vehicle_dfz").select("*").in("organization_id", orgIds).order("vehicle_id").range(from, to),
    ),
    readAll<VehicleDfzEvent>((from, to) =>
      supabase
        .from("vehicle_dfz_events")
        .select("*")
        .in("organization_id", orgIds)
        .in("kind", ["copy_issued", "copy_confirmed", "copy_revoked", "copy_waived"])
        .order("occurred_on")
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    readAll<{ id: string; full_name: string }>((from, to) =>
      supabase.from("employees").select("id, full_name").in("organization_id", orgIds).order("id").range(from, to),
    ),
  ]);
  const failed = [vehiclesRes, statesRes, eventsRes, employeesRes].find((r) => r.error);
  if (failed?.error) throw new Error(`[dfz] list read: ${failed.error.message}`);

  const states = new Map(statesRes.data.map((s) => [s.vehicle_id, s]));
  const events = groupByVehicle(eventsRes.data);
  const names = new Map(employeesRes.data.map((e) => [e.id, e.full_name]));
  return vehiclesRes.data.map((v) => {
    const s = states.get(v.id);
    const driverId = v.assigned_employee_id;
    return {
      vehicleId: v.id,
      plate: v.plate_number,
      organizationId: v.organization_id,
      state: s?.state ?? "none",
      qrIssuedOn: s?.qr_issued_on ?? null,
      activatedOn: s?.activated_on ?? null,
      assignedEmployee: driverId ? { id: driverId, name: names.get(driverId) ?? "" } : null,
      copies: currentCopies(events.get(v.id) ?? []),
    };
  });
}
