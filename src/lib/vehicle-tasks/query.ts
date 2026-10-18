// src/lib/vehicle-tasks/query.ts
import { createClient } from "@/lib/supabase/server";
import { authorNames } from "@/lib/auth/authors";
import { taskPeopleNames } from "./names";
import type { VehicleTask } from "@/types/database";

export type VehicleTaskRow = VehicleTask & {
  /** Исполнители по порядку (271: до двух — оба ответственных за автопарк). */
  assigneeNames: string[];
  authorName: string;
  /** Кто отметил «Готово» (done_by), пусто — открытая или имя не прочиталось. */
  doneByName: string;
};

/** Имена исполнителей задачи; неизвестный участник пропускается, повтор — одно имя. */
export function assigneeNamesOf(
  task: Pick<VehicleTask, "assigned_to" | "co_assigned_to">,
  nameById: Map<string, string>,
): string[] {
  const ids = [...new Set([task.assigned_to, task.co_assigned_to].filter(Boolean) as string[])];
  return ids.map((id) => nameById.get(id) ?? "").filter(Boolean);
}

/** Задачи конкретного авто (открытые сверху, новые сверху). Вызывать после гарда страницы. */
export async function getVehicleTasks(orgId: string, vehicleId: string): Promise<VehicleTaskRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("vehicle_tasks")
    .select("*")
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .order("status", { ascending: true }) // open < done
    .order("created_at", { ascending: false });
  const rows = (data as VehicleTask[]) ?? [];
  // Исполнители и «выполнил» — с отключёнными: задача — снимок, человек мог уйти
  // из команды позже (Р.8), а RLS профилей имя отключённого не отдаёт (197).
  const [people, authors] = await Promise.all([
    taskPeopleNames(orgId, rows),
    authorNames(
      supabase,
      rows.map((t) => t.created_by),
    ),
  ]);
  return rows.map((t) => ({
    ...t,
    assigneeNames: assigneeNamesOf(t, people.byMember),
    authorName: authors.get(t.created_by ?? "") ?? "",
    doneByName: t.status === "done" ? people.byUser.get(t.done_by ?? "") ?? "" : "",
  }));
}

export type OpenTaskRow = {
  id: string;
  vehicle_id: string;
  title: string;
  due_date: string | null;
  assigned_to: string | null;
  co_assigned_to: string | null;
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
    .select("id, vehicle_id, title, due_date, assigned_to, co_assigned_to, vehicle:vehicles(fleet_number, plate_number, make, model)")
    .eq("organization_id", orgId)
    .eq("status", "open");
  return ((data as unknown as {
    id: string;
    vehicle_id: string;
    title: string;
    due_date: string | null;
    assigned_to: string | null;
    co_assigned_to: string | null;
    vehicle: { fleet_number: string; plate_number: string; make: string; model: string } | null;
  }[]) ?? []).map((r) => ({
    id: r.id,
    vehicle_id: r.vehicle_id,
    title: r.title,
    due_date: r.due_date,
    assigned_to: r.assigned_to ?? null,
    co_assigned_to: r.co_assigned_to ?? null,
    fleet_number: r.vehicle?.fleet_number ?? "",
    plate_number: r.vehicle?.plate_number ?? "",
    make: r.vehicle?.make ?? "",
    model: r.vehicle?.model ?? "",
  }));
}
