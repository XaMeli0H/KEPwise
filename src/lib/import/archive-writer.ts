// Снимки строк для отката импорта. Единственное место, где решается, можно ли
// будет вернуть данные как было.
//
// Правило, из-за которого здесь всё именно так: снимок делается ДО записи.
// После — уже нечего снимать, прежнее значение затёрто. Поэтому промах снимка
// не «мелкая неприятность в журнале», а потеря возможности откатить строку, и
// человек должен об этом узнать, а не обнаружить в момент, когда откат нужен.
import type { SupabaseClient } from "@supabase/supabase-js";

type Db = SupabaseClient;

/**
 * Таблицы, которые импорт правит и, значит, обязан уметь возвращать.
 *
 * Первая тройка была с самого начала. Остальные пять добавлены после прогона
 * 11.09: шаблонный импорт писал в них без снимков, диалог отката считал только
 * по трём таблицам, а заметка о выпуске обещала «вернём к состоянию до
 * загрузки». Худший случай — повторная загрузка перезаписывала срок Ausweis,
 * и прежнего значения не было нигде.
 */
export type TrackedTable =
  | "employees"
  | "vehicles"
  | "fuel_cards"
  | "employee_documents"
  | "vehicle_documents"
  | "tours"
  | "insurance_policies"
  | "insurance_premiums"
  // «Инвентарь» (225): вещи — снимок перед правкой описания, созданные —
  // отметкой; места, заведённые импортом по имени, — отметкой (откат удалит
  // опустевшие).
  | "inventory_items"
  | "inventory_places";

/**
 * Снимок существующей строки перед обновлением.
 *
 * Возвращает текст ошибки, если снять не удалось, — вызывающий кладёт его в
 * список ошибок секции. Тихо проглатывать нельзя: импорт пройдёт, а откат по
 * этой строке молча перестанет работать.
 */
export async function snapshotBefore(
  supabase: Db,
  runId: string | null | undefined,
  orgId: string,
  table: TrackedTable,
  id: string,
  seq: number,
): Promise<string | null> {
  if (!runId) return null;
  const { data, error } = await supabase
    .from(table)
    .select("*")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) return `снимок ${table}: ${error.message}`;
  // Строки нет — обновлять нечего, и снимать нечего. Не ошибка: сам update
  // ниже вернёт «не найдено» и строка попадёт в пропущенные.
  if (!data) return null;
  const { error: insErr } = await supabase.from("import_row_snapshots").insert({
    organization_id: orgId,
    run_id: runId,
    table_name: table,
    record_id: id,
    before: data,
    seq,
  });
  return insErr ? `снимок ${table}: ${insErr.message}` : null;
}

/**
 * Отметка о строке, созданной импортом. `before: null` — записи не было.
 *
 * При откате такая уходит в архив, а не удаляется: в проекте архив вместо
 * удаления, и за созданной строкой уже могли появиться чужие отметки — акты,
 * выданная одежда, закреплённая машина.
 */
export async function snapshotCreated(
  supabase: Db,
  runId: string | null | undefined,
  orgId: string,
  table: TrackedTable,
  id: string,
  seq: number,
): Promise<string | null> {
  if (!runId) return null;
  const { error } = await supabase.from("import_row_snapshots").insert({
    organization_id: orgId,
    run_id: runId,
    table_name: table,
    record_id: id,
    before: null,
    seq,
  });
  return error ? `снимок ${table}: ${error.message}` : null;
}

/**
 * Счётчик порядка внутри одной загрузки. Порядок сохраняем, чтобы при разборе
 * инцидента было видно, в какой последовательности импорт менял данные, —
 * и чтобы откат шёл тем же путём назад.
 */
export function seqCounter(): () => number {
  let n = 0;
  return () => n++;
}
