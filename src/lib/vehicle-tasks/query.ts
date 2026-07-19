// src/lib/vehicle-tasks/query.ts
import { createClient } from "@/lib/supabase/server";
import { getMembers } from "@/lib/members/query";
import { authorNames } from "@/lib/auth/authors";
import type { VehicleTask } from "@/types/database";

export type VehicleTaskRow = VehicleTask & { assigneeName: string | null; authorName: string };

/** Задачи конкретного авто (открытые сверху, новые сверху). */
export async function getVehicleTasks(orgId: string, vehicleId: string): Promise<VehicleTaskRow[]> {
  const supabase = await createClient();
  const [{ data }, members] = await Promise.all([
    supabase
      .from("vehicle_tasks")
      .select("*")
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .order("status", { ascending: true }) // open < done
      .order("created_at", { ascending: false }),
    getMembers(orgId),
  ]);
  const rows = (data as VehicleTask[]) ?? [];
  const nameById = new Map(members.map((m) => [m.id, m.fullName]));
  const authors = await authorNames(supabase, rows.map((t) => t.created_by));
  return rows.map((t) => ({
    ...t,
    assigneeName: t.assigned_to ? nameById.get(t.assigned_to) ?? null : null,
    authorName: authors.get(t.created_by ?? "") ?? "",
  }));
}

export type OpenTaskRow = {
  id: string;
  vehicle_id: string;
  title: string;
  due_date: string | null;
  fleet_number: string;
  plate_number: string;
  make: string;
  model: string;
};

export type DoneTaskRow = {
  id: string;
  vehicle_id: string;
  title: string;
  done_at: string | null;
  fleet_number: string;
  plate_number: string;
};

/** Недавно завершённые задачи — для «Истории» уведомлений. */
export async function getDoneVehicleTasks(orgId: string, limit = 20): Promise<DoneTaskRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("vehicle_tasks")
    .select("id, vehicle_id, title, done_at, vehicle:vehicles(fleet_number, plate_number)")
    .eq("organization_id", orgId)
    .eq("status", "done")
    .order("done_at", { ascending: false })
    .limit(limit);
  return ((data as unknown as {
    id: string;
    vehicle_id: string;
    title: string;
    done_at: string | null;
    vehicle: { fleet_number: string; plate_number: string } | null;
  }[]) ?? []).map((r) => ({
    id: r.id,
    vehicle_id: r.vehicle_id,
    title: r.title,
    done_at: r.done_at,
    fleet_number: r.vehicle?.fleet_number ?? "",
    plate_number: r.vehicle?.plate_number ?? "",
  }));
}

/** Все открытые задачи организации — для фида напоминаний (Фаза C). */
export async function getOpenVehicleTasks(orgId: string): Promise<OpenTaskRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("vehicle_tasks")
    .select("id, vehicle_id, title, due_date, vehicle:vehicles(fleet_number, plate_number, make, model)")
    .eq("organization_id", orgId)
    .eq("status", "open");
  return ((data as unknown as {
    id: string;
    vehicle_id: string;
    title: string;
    due_date: string | null;
    vehicle: { fleet_number: string; plate_number: string; make: string; model: string } | null;
  }[]) ?? []).map((r) => ({
    id: r.id,
    vehicle_id: r.vehicle_id,
    title: r.title,
    due_date: r.due_date,
    fleet_number: r.vehicle?.fleet_number ?? "",
    plate_number: r.vehicle?.plate_number ?? "",
    make: r.vehicle?.make ?? "",
    model: r.vehicle?.model ?? "",
  }));
}
