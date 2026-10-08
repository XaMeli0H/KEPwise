"use server";

// Фото сотрудника. С 27.09 файл сюда не приходит: браузер сам вырезает квадрат
// 400×400 по выбранному фокусу, ужимает в JPEG и кладёт в бакет
// (`photo-crop-client.ts`) — у server action лимит тела 2 МБ, а фото с телефона
// весит 2–6 МБ и раньше просто не доходило. Здесь только сверка пути (папка
// этого сотрудника своей организации, объект на месте, JPEG до 1 МБ) и запись.
import { ActionError } from "@/lib/actions/action-error";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { companyOrgIdsOf, removeEmployeeFiles } from "@/lib/personnel/sick-notes-server";
import { assertUploadedObject, removeUploadedObject } from "@/lib/storage/uploaded-object-server";
import { PHOTO_STORED_MAX_BYTES } from "@/lib/personnel/photo-crop";
import { assertOwned } from "./ownership";
import { explainDbError } from "./explain-error";

async function requireEmployeeAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const ok =
    canEditModule(session, "fleet") ||
    canEditModule(session, "hr");
  if (!ok) throw refuseEdit(session);
  return session;
}

function photoFolder(orgId: string, employeeId: string): string {
  return `${orgId}/employees/${employeeId}/`;
}

/**
 * Прежнее фото — служебным ключом ПОСЛЕ гарда: удалять в бакете вправе только
 * администратор (008), и у кадровика без админства старый снимок молча
 * оставался бы сиротой. Путь сверяем с папкой `employees` ЭТОГО сотрудника под
 * локациями компании (`removeEmployeeFiles`): после переезда фото лежит под
 * прежней локацией, и сверка только с текущей оставляла его сиротой навсегда.
 * Путь чужой компании или чужого человека не трогаем.
 */
async function removeOldPhoto(
  path: string,
  org: { id: string; parent_id?: string | null },
  employeeId: string,
) {
  try {
    const companyOrgIds = await companyOrgIdsOf(org);
    const { error } = await removeEmployeeFiles(companyOrgIds, employeeId, "employees", [path]);
    if (error) console.error("[employee-photo] old photo not removed:", error);
  } catch (e) {
    console.error("[employee-photo] old photo not removed:", e instanceof Error ? e.message : e);
  }
}

/** Записать фото сотрудника: путь уже загруженного браузером квадрата 400×400. */
export async function setEmployeePhoto(input: { employee_id: string; path: string }) {
  const session = await requireEmployeeAccess();
  const employeeId = String(input?.employee_id ?? "").trim();
  const path = String(input?.path ?? "").trim();
  if (!employeeId || !path) throw new ActionError("no_file");

  const orgId = session.organization!.id;
  const supabase = await createClient();
  await assertOwned(supabase, "employees", employeeId, orgId, "employee_not_found");
  await assertUploadedObject(path, photoFolder(orgId, employeeId), {
    accept: "image",
    maxBytes: PHOTO_STORED_MAX_BYTES,
  });

  const { data: prev } = await supabase
    .from("employees")
    .select("photo_path")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();

  // `.select` ради счётчика: отказ RLS — ноль строк без ошибки, и «фото
  // сохранено» без сохранения было бы худшим ответом.
  const { data: updated, error } = await supabase
    .from("employees")
    .update({ photo_path: path })
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .select("id");
  if (error || !updated?.length) {
    await removeUploadedObject(path);
    if (error) throw new ActionError(explainDbError(error));
    throw new ActionError("errNoRightsHere");
  }

  const oldPath = prev?.photo_path as string | null | undefined;
  if (oldPath && oldPath !== path) await removeOldPhoto(oldPath, session.organization!, employeeId);

  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/employees");
}

/** Убрать фото: обнулить ссылку и удалить файл. */
export async function removeEmployeePhoto(formData: FormData) {
  const session = await requireEmployeeAccess();
  const employeeId = String(formData.get("employee_id") ?? "").trim();
  if (!employeeId) return;
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const { data: prev } = await supabase
    .from("employees")
    .select("photo_path")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();

  const { data: updated, error } = await supabase
    .from("employees")
    .update({ photo_path: null })
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!updated?.length) throw new ActionError("errNoRightsHere");

  if (prev?.photo_path) await removeOldPhoto(prev.photo_path as string, session.organization!, employeeId);

  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/employees");
}
