"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, isAdmin, canEditModule, canWrite } from "@/lib/auth/session";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";

/**
 * Права субъекта данных (DSGVO Art. 15–17):
 *  - exportEmployeeData — выгрузка всех данных сотрудника (право на доступ/переносимость).
 *  - deleteEmployeeData — безвозвратное удаление (право на забвение).
 */

// Выгрузка данных сотрудника. Доступ: владелец/админ или edit по hr/fleet. Org-scoped.
export async function exportEmployeeData(
  employeeId: string,
): Promise<{ ok: boolean; error?: string; data?: object }> {
  const session = await getSessionContext();
  if (!session?.organization) return { ok: false, error: "unauthorized" };
  const allowed =
    isAdmin(session) || canEditModule(session, "hr") || canEditModule(session, "fleet");
  if (!allowed) return { ok: false, error: "forbidden" };

  const orgId = session.organization.id;
  const supabase = await createClient();

  const [{ data: employee }, { data: documents }, { data: sickLeaves }, { data: leaves }] =
    await Promise.all([
      supabase.from("employees").select("*").eq("id", employeeId).eq("organization_id", orgId).single(),
      supabase.from("employee_documents").select("*").eq("employee_id", employeeId).eq("organization_id", orgId),
      supabase.from("sick_leaves").select("*").eq("employee_id", employeeId).eq("organization_id", orgId),
      supabase.from("leaves").select("*").eq("employee_id", employeeId).eq("organization_id", orgId),
    ]);

  if (!employee) return { ok: false, error: "not_found" };

  return {
    ok: true,
    data: {
      exportedAt: new Date().toISOString(),
      employee,
      documents: documents ?? [],
      sickLeaves: sickLeaves ?? [],
      leaves: leaves ?? [],
    },
  };
}

// Безвозвратное удаление сотрудника и его данных. Доступ: только владелец/админ. Org-scoped.
// employee_documents / sick_leaves / leaves имеют FK на employees с ON DELETE CASCADE —
// поэтому удаления строки сотрудника достаточно, дочерние строки удалятся автоматически.
// Файлы в Storage не каскадятся — собираем их пути заранее и удаляем best-effort.
export async function deleteEmployeeData(
  employeeId: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) return { ok: false, error: "forbidden" };
  if (!canWrite(session)) return { ok: false, error: "subscription_read_only" };

  const orgId = session.organization.id;
  const supabase = await createClient();

  // Сначала собираем пути файлов, пока строки ещё существуют.
  const [{ data: employee }, { data: documents }] = await Promise.all([
    supabase.from("employees").select("photo_path").eq("id", employeeId).eq("organization_id", orgId).single(),
    supabase.from("employee_documents").select("file_path").eq("employee_id", employeeId).eq("organization_id", orgId),
  ]);

  if (!employee) return { ok: false, error: "not_found" };

  const paths: string[] = [];
  if (employee.photo_path) paths.push(employee.photo_path);
  for (const d of documents ?? []) {
    if (d.file_path) paths.push(d.file_path);
  }

  // Удаляем строку сотрудника (org-scoped) — дочерние строки уйдут каскадом.
  const { error: delErr } = await supabase
    .from("employees")
    .delete()
    .eq("id", employeeId)
    .eq("organization_id", orgId);
  if (delErr) return { ok: false, error: delErr.message };

  // Удаляем файлы из Storage — best-effort, ошибка не валит операцию.
  if (paths.length > 0) {
    await supabase.storage.from(STORAGE_BUCKETS.documents).remove(paths);
  }

  revalidatePath("/employees");
  return { ok: true };
}
