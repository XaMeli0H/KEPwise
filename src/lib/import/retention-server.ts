// Срок хранения исходников импорта: 90 дней, потом файл удаляется.
//
// Удаляется ФАЙЛ, а не запись о загрузке. Строка в `import_runs` остаётся
// навсегда: по ней видно, что и когда грузили, даже когда самого файла уже
// нет. Иначе история молча теряла бы куски, и разбирать спор было бы нечем.
//
// Работает через service-role: политику на удаление в бакете мы намеренно не
// заводили — человеку исходник удалять нельзя, он улика при разборе спора.
// Гард выше: CRON_SECRET у роута.

import { createAdminClient } from "@/lib/supabase/admin";

export interface RetentionResult {
  /** Сколько загрузок обработано. */
  runs: number;
  /** Сколько файлов удалено из бакета. */
  deleted: number;
  errors: string[];
}

/** За один проход берём пачку: у ночного крона общий бюджет времени. */
const BATCH = 200;

export async function sweepImportFiles(now = new Date()): Promise<RetentionResult> {
  const supabase = createAdminClient();
  const result: RetentionResult = { runs: 0, deleted: 0, errors: [] };

  const { data, error } = await supabase
    .from("import_runs")
    .select("id, file_path")
    .lte("expires_at", now.toISOString())
    .is("file_deleted_at", null)
    .limit(BATCH);
  if (error) {
    result.errors.push(error.message);
    return result;
  }

  const runs = data ?? [];
  result.runs = runs.length;
  if (!runs.length) return result;

  const paths = runs.map((r) => r.file_path as string).filter(Boolean);
  if (paths.length) {
    const { error: rmError } = await supabase.storage.from("imports").remove(paths);
    // Отметку не ставим, пока файл не удалён: иначе следующий проход решит, что
    // работа сделана, и исходник останется лежать дольше объявленного срока.
    if (rmError) {
      result.errors.push(rmError.message);
      return result;
    }
    result.deleted = paths.length;
  }

  const { error: markError } = await supabase
    .from("import_runs")
    .update({ file_deleted_at: now.toISOString() })
    .in("id", runs.map((r) => r.id as string));
  if (markError) result.errors.push(markError.message);

  return result;
}
