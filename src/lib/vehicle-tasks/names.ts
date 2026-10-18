// src/lib/vehicle-tasks/names.ts
// Имена людей задачи по машине (271, Р.8): исполнители (assigned_to /
// co_assigned_to — organization_members.id) и «выполнил» (done_by — user id).
// Задача — снимок: исполнитель мог уйти из команды позже, а имя отключённого RLS
// профилей не отдаёт (197: «co-member» — только активные), и оно молча пропадало.
// Поэтому — сервисным клиентом, но узко: только эти id и только участники ЭТОЙ
// организации (включая отключённых), только id и full_name. Вызывать после гарда
// страницы или действия — образец `settings/responsibilities/page.tsx`.
import { createAdminClient } from "@/lib/supabase/admin";
import type { VehicleTask } from "@/types/database";

export type TaskPeopleNames = {
  /** organization_members.id → имя (исполнители). */
  byMember: Map<string, string>;
  /** user id → имя (done_by). */
  byUser: Map<string, string>;
};

type TaskPeople = Partial<Pick<VehicleTask, "assigned_to" | "co_assigned_to" | "done_by">>;

const uniq = (ids: (string | null | undefined)[]) => [...new Set(ids.filter(Boolean) as string[])];

export async function taskPeopleNames(orgId: string, tasks: TaskPeople[]): Promise<TaskPeopleNames> {
  const memberIds = uniq(tasks.flatMap((t) => [t.assigned_to, t.co_assigned_to]));
  const doneIds = uniq(tasks.map((t) => t.done_by));
  const out: TaskPeopleNames = { byMember: new Map(), byUser: new Map() };
  if (!memberIds.length && !doneIds.length) return out;

  const admin = createAdminClient();
  const none = Promise.resolve({ data: [] as { id: string; user_id: string }[], error: null });
  const [byId, byUserId] = await Promise.all([
    memberIds.length
      ? admin.from("organization_members").select("id, user_id").eq("organization_id", orgId).in("id", memberIds)
      : none,
    doneIds.length
      ? admin.from("organization_members").select("id, user_id").eq("organization_id", orgId).in("user_id", doneIds)
      : none,
  ]);
  if (byId.error) console.error("taskPeopleNames: members by id", byId.error.message);
  if (byUserId.error) console.error("taskPeopleNames: members by user", byUserId.error.message);
  const members = [...(byId.data ?? []), ...(byUserId.data ?? [])] as { id: string; user_id: string }[];
  const userIds = uniq(members.map((m) => m.user_id));
  if (!userIds.length) return out;

  const { data: profiles, error } = await admin.from("profiles").select("id, full_name").in("id", userIds);
  if (error) console.error("taskPeopleNames: profiles", error.message);
  const nameByUser = new Map(
    ((profiles ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name ?? ""]),
  );
  for (const m of byId.data ?? []) out.byMember.set(m.id, nameByUser.get(m.user_id) ?? "");
  // done_by — только участник этой организации: чужой user id имени не получает.
  for (const m of byUserId.data ?? []) out.byUser.set(m.user_id, nameByUser.get(m.user_id) ?? "");
  return out;
}
