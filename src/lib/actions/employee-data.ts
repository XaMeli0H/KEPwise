"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext, isAdmin, canEditModule, canWrite } from "@/lib/auth/session";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { DSGVO_DELETED_REASON } from "@/lib/reports/people";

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

  // Ключ скана Krankenschein (182) — только кадрам: редактор автопарка видит
  // строки больничных (RLS), но не файл, а имя файла может нести диагноз.
  const sickRows = (sickLeaves ?? []).map((row) =>
    isAdmin(session) || canEditModule(session, "hr") ? row : { ...row, certificate_path: undefined },
  );

  return {
    ok: true,
    data: {
      exportedAt: new Date().toISOString(),
      employee,
      documents: documents ?? [],
      sickLeaves: sickRows,
      leaves: leaves ?? [],
    },
  };
}

/**
 * Право на стирание (DSGVO Art. 17).
 *
 * Два исхода, и оба — «данных о человеке больше нет»:
 *
 *  • **Удаление строки.** Когда за сотрудником нет подписанных актов передачи и
 *    закреплений машин. Дочерние строки (документы, больничные, отпуска,
 *    уведомления, периоды) уходят каскадом.
 *
 *  • **Обезличивание.** Когда акты есть. Подписанный акт передачи хранится
 *    10 лет по HGB и потому запрещает удаление строки (`ON DELETE RESTRICT` на
 *    `vehicle_handovers.to_employee_id` и `vehicle_assignments.employee_id`).
 *    Раньше это выглядело так: человек нажимал «Удалить безвозвратно»,
 *    внешний ключ отказывал, а интерфейс молчал — запрос субъекта данных
 *    считался выполненным и не выполнялся. Теперь строка остаётся ради актов,
 *    но всё личное из неё вычищается, дочерние таблицы удаляются явно, аккаунт
 *    отвязывается, файлы стираются. Акт продолжает ссылаться на «удалённого
 *    сотрудника» — это и есть стандартный ответ Art. 17 при сроке хранения.
 *
 * Возвращаем `mode`, чтобы интерфейс сказал человеку, что именно произошло.
 */
export async function deleteEmployeeData(
  employeeId: string,
): Promise<{ ok: boolean; error?: string; mode?: "deleted" | "anonymized" }> {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) return { ok: false, error: "forbidden" };
  if (!canWrite(session)) return { ok: false, error: "subscription_read_only" };

  const orgId = session.organization.id;
  const supabase = await createClient();

  // Сначала собираем пути файлов, пока строки ещё существуют.
  const [
    { data: employee },
    { data: documents },
    { data: notices },
    { count: acts },
    { count: assignments },
    { count: fines },
    { count: accidents },
  ] =
    await Promise.all([
      supabase.from("employees").select("photo_path").eq("id", employeeId).eq("organization_id", orgId).single(),
      supabase.from("employee_documents").select("file_path").eq("employee_id", employeeId).eq("organization_id", orgId),
      // HTML-снимок уведомления § 2a содержит полное имя — его тоже стираем.
      supabase.from("employee_ausweis_notices").select("file_path").eq("employee_id", employeeId).eq("organization_id", orgId),
      supabase
        .from("vehicle_handovers")
        .select("*", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .eq("to_employee_id", employeeId),
      supabase
        .from("vehicle_assignments")
        .select("*", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .eq("employee_id", employeeId),
      // Штраф (162) и ДТП (164) держат водителя внешним ключом `on delete restrict`:
      // оплаченный штраф — расход фирмы, по ДТП ушёл Unfallbericht страховой.
      // Без этих счётчиков ветка «удалить» упиралась бы в ключ сырой ошибкой,
      // а обезличивание не запускалось вовсе.
      supabase
        .from("fines")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .eq("driver_id", employeeId),
      supabase
        .from("accidents")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .eq("driver_id", employeeId),
    ]);

  if (!employee) return { ok: false, error: "not_found" };

  const paths: string[] = [];
  if (employee.photo_path) paths.push(employee.photo_path);
  for (const d of documents ?? []) {
    if (d.file_path) paths.push(d.file_path);
  }
  for (const n of notices ?? []) {
    if (n.file_path) paths.push(n.file_path as string);
  }

  const mustKeepRow = (acts ?? 0) > 0 || (assignments ?? 0) > 0 || (fines ?? 0) > 0 || (accidents ?? 0) > 0;
  let mode: "deleted" | "anonymized";

  if (!mustKeepRow) {
    // `.select("id")` обязателен: отказ политики — не ошибка, а ноль строк.
    const { data: removed, error: delErr } = await supabase
      .from("employees")
      .delete()
      .eq("id", employeeId)
      .eq("organization_id", orgId)
      .select("id");
    if (delErr) return { ok: false, error: delErr.message };
    if (!removed?.length) return { ok: false, error: "forbidden" };
    mode = "deleted";
  } else {
    // Дочерние таблицы — явно: каскад срабатывает только при удалении строки.
    // `employee_ausweis_notices` в списке нет намеренно: у таблицы нет политики на
    // удаление (070, append-only как доказательство вручения), `.delete()`
    // вернул бы ноль строк молча. Строка остаётся — после обезличивания она
    // ссылается на «Gelöschte Person» и никого не называет; файл с именем
    // стирается из бакета выше.
    for (const table of ["employee_documents", "sick_leaves", "leaves", "employment_periods"] as const) {
      // Ноль строк здесь законен (у человека могло не быть больничных), поэтому
      // по результату не отказываем — но ошибку политики видим и не глотаем.
      const { error } = await supabase
        .from(table)
        .delete()
        .eq("employee_id", employeeId)
        .eq("organization_id", orgId)
        .select("id");
      if (error) return { ok: false, error: error.message };
    }
    const { data: scrubbed, error: updErr } = await supabase
      .from("employees")
      .update({
        full_name: "Gelöschte Person",
        first_name: "",
        last_name: "",
        employee_code: null,
        phone: "",
        address: "",
        birth_date: null,
        tax_id: "",
        social_security_number: "",
        health_insurance: "",
        iban: "",
        notes: "",
        photo_path: null,
        licence_categories: [],
        licence_country: null,
        children_count: null,
        onboarding: {},
        user_id: null,
        is_active: false,
        archived_at: new Date().toISOString(),
        archived_by: session.userId,
        archive_reason: DSGVO_DELETED_REASON,
      })
      .eq("id", employeeId)
      .eq("organization_id", orgId)
      .select("id");
    if (updErr) return { ok: false, error: updErr.message };
    if (!scrubbed?.length) return { ok: false, error: "forbidden" };
    mode = "anonymized";
  }

  // Удаляем файлы из Storage — best-effort, ошибка не валит операцию.
  if (paths.length > 0) {
    await supabase.storage.from(STORAGE_BUCKETS.documents).remove(paths);
  }
  // Папка документов сотрудника целиком: файл, выбранный в форме и не
  // сохранённый, лежит там без строки (сирота) и иначе пережил бы удаление по
  // ст. 17 — сервисным ключом, как removeEmployeeFile.
  try {
    const admin = createAdminClient();
    // Та же папка у сканов Krankenschein (182): данные о здоровье, стираем целиком.
    for (const prefix of ["employee-docs", "sick-notes"] as const) {
      const folder = `${orgId}/${prefix}/${employeeId}`;
      const { data: files } = await admin.storage.from(STORAGE_BUCKETS.documents).list(folder, { limit: 1000 });
      const names = (files ?? []).map((f) => `${folder}/${f.name}`);
      if (names.length) await admin.storage.from(STORAGE_BUCKETS.documents).remove(names);
    }
  } catch {
    // нет сервисного ключа — строки уже стёрты, файлы по путям выше сняты
  }

  revalidatePath("/employees");
  return { ok: true, mode };
}
