// src/lib/cards/holder-change.ts — строки журнала передач при смене держателя вне мастера передачи.
// Резолвер заправок (fuel-audit/resolve.ts) берёт держателя только из журнала, поэтому каждая смена
// current_holder_id обязана оставить в нём след (решение контролёра 21). Без I/O.
//
// Пометки — КЛЮЧИ словаря, а не готовый текст: запись читают в шести локалях, и текст берётся на
// языке того, кто действие сделал (как `cardReturnedOnArchive` у увольнения, решение 23).

/** Пометка строки issued при заведении карты с держателем (решение 14, как бэкфилл 151). */
export const CARD_CREATED_NOTE_KEY = "fcNoteCreated";
/** Пометка строк, записанных при смене держателя импортом файла. */
export const IMPORT_HOLDER_NOTE_KEY = "fcNoteImport";
/** Пометка строк, записанных откатом импорта. */
export const IMPORT_ROLLBACK_NOTE_KEY = "fcNoteImportRollback";

export type HolderHandoverRow = {
  action: "returned" | "issued";
  employee_id: string;
  occurred_on: string;
  note: string;
};

/**
 * Смена держателя prev → next одной датой: сначала returned прежнему, потом issued новому.
 * Без изменения — пусто. Порядок важен: в один день резолвер берёт созданную последней, поэтому
 * писать строки нужно по одной, в этом порядке, а не одной пакетной вставкой (равный created_at).
 */
export function holderChangeHandovers(
  prev: string | null,
  next: string | null,
  date: string,
  note: string,
): HolderHandoverRow[] {
  if ((prev ?? null) === (next ?? null)) return [];
  const rows: HolderHandoverRow[] = [];
  if (prev) rows.push({ action: "returned", employee_id: prev, occurred_on: date, note });
  if (next) rows.push({ action: "issued", employee_id: next, occurred_on: date, note });
  return rows;
}

/**
 * Ключ пометки возврата, когда статус карты снимает держателя (решение контролёра 22). Иначе
 * заправки по утерянной карте тихо приписались бы прежнему держателю — ровно тот случай, ради
 * которого аудит. null — статус держателя не снимает.
 */
export function statusReturnNoteKey(status: string): string | null {
  if (status === "lost") return "fcNoteLost";
  if (status === "blocked") return "fcNoteBlocked";
  if (status === "archived") return "fcNoteArchived";
  return null;
}
