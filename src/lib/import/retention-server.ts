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
import { isFuelStatementArchivePath } from "@/lib/fuel-audit/archive-path";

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

/** Срок хранения исходника ВЫПИСКИ топлива (спек аудита топлива § 4.1). Счёт живёт бессрочно. */
export const FUEL_STATEMENT_FILE_DAYS = 90;

/**
 * Файлы выписок топлива (151) старше 90 дней. Та же логика, что у импорта: удаляется
 * файл, запись о выписке и её заправки остаются навсегда; archive_path = null — признак
 * «исходник убран по сроку». Служебный ключ: человеку исходник живой выписки удалять нельзя.
 *
 * Счета (`source_kind = "invoice_pdf"`, 168) чистка не трогает: счёт — бухгалтерский
 * документ и хранится БЕССРОЧНО (решение владельца 21.09, HGB). Срок 90 дней относится
 * только к выпискам Umsatzliste.
 */
export async function sweepFuelStatementFiles(now = new Date()): Promise<RetentionResult> {
  const supabase = createAdminClient();
  const result: RetentionResult = { runs: 0, deleted: 0, errors: [] };
  const cutoff = new Date(now.getTime() - FUEL_STATEMENT_FILE_DAYS * 86_400_000).toISOString();

  const { data, error } = await supabase
    .from("fuel_statements")
    .select("id, organization_id, archive_path, source_kind")
    // Счёт — бухгалтерский документ и хранится бессрочно (решение владельца 21.09):
    // чистка 90 дней берёт ТОЛЬКО выписки Umsatzliste.
    .eq("source_kind", "umsatzliste_xlsx")
    .lte("uploaded_at", cutoff)
    .not("archive_path", "is", null)
    .order("uploaded_at")
    .limit(BATCH);
  if (error) {
    result.errors.push(error.message);
    return result;
  }

  // Локации компаний этих выписок (230): выписка лежит в голове, а её файл, загруженный в депо
  // до 230, остался в папке депо. Список строится из `organizations`, а не из пути — он и есть
  // граница «своей компании».
  const heads = [...new Set((data ?? []).map((s) => s.organization_id as string))];
  const companyOrgs = new Map<string, string[]>(heads.map((h) => [h, [h]]));
  if (heads.length) {
    const { data: orgs, error: orgErr } = await supabase.from("organizations").select("id, parent_id")
      .in("parent_id", heads).limit(1000);
    if (orgErr) {
      result.errors.push(orgErr.message);
      return result;
    }
    for (const o of orgs ?? []) companyOrgs.get(o.parent_id as string)?.push(o.id as string);
  }

  // Второй слой к проверке пути (168/230): удаляем только ровно путь этой выписки в папке
  // локации ЕЁ компании. Ключ сервиса видит весь бакет, и чужой путь в archive_path стёр бы
  // чужие файлы.
  const statements = (data ?? []).filter((s) => {
    // Вид источника передаём ЯВНО: расширение пути зависит от него (168), и умолчание
    // здесь было бы совпадением, а не решением — у счёта путь кончается на .pdf.
    const ok = isFuelStatementArchivePath(
      s.archive_path as string, s.id as string, "umsatzliste_xlsx",
      companyOrgs.get(s.organization_id as string) ?? [s.organization_id as string],
    );
    if (!ok) result.errors.push(`fuel statement ${s.id as string}: unexpected archive_path, skipped`);
    return ok;
  });
  result.runs = statements.length;
  if (!statements.length) return result;

  const paths = statements.map((s) => s.archive_path as string);
  const { error: rmError } = await supabase.storage.from("imports").remove(paths);
  // Путь не стираем, пока файл не удалён: иначе исходник остался бы без ссылки навсегда.
  if (rmError) {
    result.errors.push(rmError.message);
    return result;
  }
  result.deleted = paths.length;

  const { error: markError } = await supabase
    .from("fuel_statements")
    .update({ archive_path: null })
    .in("id", statements.map((s) => s.id as string));
  if (markError) result.errors.push(markError.message);

  return result;
}
