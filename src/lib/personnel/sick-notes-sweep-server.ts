// Ночная уборка сканов Krankenschein без строки (182).
//
// Загрузка идёт при выборе файла, до «Сохранить»: закрыл форму, упала запись,
// выбрал другой файл — объект остаётся в `documents/<org>/sick-notes/<emp>/`
// без строки в sick_leave_certificates (186). Это данные о здоровье без цели хранения (ст. 5 и
// 9 DSGVO), и удалить их из приложения некому: delete-политика бакета для
// sick-notes закрыта (182). Поэтому раз в сутки сервисный ключ снимает всё,
// что старше суток и на что не ссылается ни одна строка. Сутки — чтобы не
// снести файл из формы, которую человек заполняет прямо сейчас.
//
// Форма, открытая дольше суток, всё же может остаться без файла — и это не
// тихо: addSickLeave проверяет объект в бакете и отвечает `sickCertGone`, форма
// сбрасывает поле (QA 26.09, T2). Срок НЕ подняли до 72 ч: это данные о
// здоровье без цели хранения, и лишние двое суток в бакете ради редкого
// «оставил форму на выходные» не стоят — повторная загрузка стоит секунду.
import { createAdminClient } from "@/lib/supabase/admin";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { readAll } from "@/lib/supabase/paged";

const MIN_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Все пути сканов, на которые ссылается хоть одна строка — ВО ВСЕЙ базе, а не
 * в организации папки. До 186 уборка сверяла папку депо со строками ЭТОГО же
 * депо, а переезд человека (move_employee_to_location) уносит строки
 * больничного в другое депо, оставляя файл под старым префиксом: через сутки
 * уборка снимала живой скан (баг на проде с 182). Путь уникален глобально,
 * поэтому общий список безопасен и прост. Колонка 182 — страховкой: мост-триггер
 * переносит её в таблицу, но уборка не должна зависеть от того, успел ли он.
 * Не прочитали хоть одну из двух — не удаляем ничего.
 */
export async function referencedSickNotePaths(
  admin: ReturnType<typeof createAdminClient>,
): Promise<Set<string> | null> {
  const [certs, legacy] = await Promise.all([
    readAll<{ file_path: string }>((from, to) =>
      admin.from("sick_leave_certificates").select("file_path").order("id").range(from, to),
    ),
    readAll<{ certificate_path: string | null }>((from, to) =>
      admin
        .from("sick_leaves")
        .select("certificate_path")
        .not("certificate_path", "is", null)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (certs.error || legacy.error) return null;
  const set = new Set<string>();
  for (const r of certs.data) set.add(r.file_path);
  for (const r of legacy.data) if (r.certificate_path) set.add(r.certificate_path);
  return set;
}

export async function sweepOrphanSickNotes(now = Date.now()): Promise<{ orgs: number; removed: number; errors: number }> {
  const admin = createAdminClient();
  const bucket = admin.storage.from(STORAGE_BUCKETS.documents);
  const { data: orgs, error: orgErr } = await admin.from("organizations").select("id");
  if (orgErr) throw new Error(orgErr.message);
  // Список ссылок — ОДИН раз и до первого удаления: не знаем, на что ссылаются
  // строки, — не трогаем ничего.
  const referenced = await referencedSickNotePaths(admin);
  if (!referenced) return { orgs: (orgs ?? []).length, removed: 0, errors: 1 };
  let removed = 0;
  let errors = 0;
  for (const org of orgs ?? []) {
    const orgId = org.id as string;
    const { data: folders, error: listErr } = await bucket.list(`${orgId}/sick-notes`, { limit: 1000 });
    if (listErr) {
      errors += 1;
      continue;
    }
    if (!folders?.length) continue;
    const stale: string[] = [];
    for (const folder of folders) {
      // В списке папки лежат подпапки сотрудников (без id у папок) — в них файлы.
      if (folder.id) continue;
      const prefix = `${orgId}/sick-notes/${folder.name}`;
      const { data: files, error: fErr } = await bucket.list(prefix, { limit: 1000 });
      if (fErr) {
        errors += 1;
        continue;
      }
      for (const f of files ?? []) {
        const path = `${prefix}/${f.name}`;
        const createdAt = Date.parse(f.created_at ?? "");
        if (referenced.has(path)) continue;
        if (!Number.isFinite(createdAt) || now - createdAt < MIN_AGE_MS) continue;
        stale.push(path);
      }
    }
    if (stale.length) {
      const { error: rmErr } = await bucket.remove(stale);
      if (rmErr) errors += 1;
      else removed += stale.length;
    }
  }
  return { orgs: (orgs ?? []).length, removed, errors };
}
