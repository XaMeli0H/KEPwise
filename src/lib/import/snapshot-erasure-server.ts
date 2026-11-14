// Стирание человека по ст. 17 DSGVO: его данные в снимках импорта.
//
// Снимок листа сотрудников — строка «как было» целиком, с адресом, Steuer-ID,
// SV-номером и IBAN. Пока он лежит, человек стёрт только наполовину: номера
// остаются в базе, а откат этой загрузки (он возможен 30 дней) вернул бы их в
// карточку поверх обезличивания. Поэтому снимки уходят вместе с человеком, а не
// ждут ночной чистки по сроку (`sweepImportSnapshots`).
//
// Служебный ключ: у людей права удалять снимки нет вовсе (106, отзыв delete).
// Вызывать только ПОСЛЕ гарда действия и сверки, что сотрудник — из организации
// вызывающего. Фильтра по организации здесь нет намеренно: id сотрудника
// глобально уникален, а снимок лежит в организации ЗАГРУЗКИ — после переезда
// человека между локациями это не та локация, где он сейчас.
import type { SupabaseClient } from "@supabase/supabase-js";
import { snapshotErasureFilters } from "./snapshot-retention";

/**
 * Удаляет содержимое снимков человека. Возвращает текст ошибки или `null`.
 *
 * Отметки «строку создал импорт» (`before is null`) остаются: данных в них нет,
 * а отчёты читают их бессрочно. Ноль удалённых строк законен — человека могли
 * завести руками, а не загрузкой.
 */
export async function eraseImportSnapshotsOf(admin: SupabaseClient, employeeId: string): Promise<string | null> {
  for (const filter of snapshotErasureFilters()) {
    const { error } = await admin
      .from("import_row_snapshots")
      .delete()
      .eq("table_name", filter.table)
      .eq(filter.column, employeeId)
      .not("before", "is", null)
      .select("id");
    if (error) return error.message;
  }
  return null;
}
