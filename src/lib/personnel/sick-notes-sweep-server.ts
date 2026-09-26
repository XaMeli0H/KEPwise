// Ночная уборка сканов Krankenschein без строки (182).
//
// Загрузка идёт при выборе файла, до «Сохранить»: закрыл форму, упала запись,
// выбрал другой файл — объект остаётся в `documents/<org>/sick-notes/<emp>/`
// без строки в sick_leaves. Это данные о здоровье без цели хранения (ст. 5 и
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

export async function sweepOrphanSickNotes(now = Date.now()): Promise<{ orgs: number; removed: number; errors: number }> {
  const admin = createAdminClient();
  const bucket = admin.storage.from(STORAGE_BUCKETS.documents);
  const { data: orgs, error: orgErr } = await admin.from("organizations").select("id");
  if (orgErr) throw new Error(orgErr.message);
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
    const { data: rows, error: rowsErr } = await readAll<{ certificate_path: string | null }>((from, to) =>
      admin
        .from("sick_leaves")
        .select("certificate_path")
        .eq("organization_id", orgId)
        .not("certificate_path", "is", null)
        .order("id")
        .range(from, to),
    );
    if (rowsErr) {
      // Не знаем, на что ссылаются строки, — ничего не удаляем в этой организации.
      errors += 1;
      continue;
    }
    const referenced = new Set(rows.map((r) => r.certificate_path).filter(Boolean) as string[]);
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
