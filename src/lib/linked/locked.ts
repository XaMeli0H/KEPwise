// Отказ стража «как мяч» (238, `company_transfer_lock`): переданную машину или вещь у
// прежней фирмы не оживить и не удалить мимо передачи. База отвечает
// `transferred_record_locked:<фирма, где объект сейчас>`.
//
// Отдельный модуль без импортов: его зовёт общий разбор ошибок базы
// (src/lib/actions/explain-error.ts), а logic.ts сам зависит от него — общий модуль дал
// бы цикл.

export type LockedKind = "vehicle" | "inventory_item";

/**
 * Код для `ActionError` с названием фирмы (`{n}` в тексте); null — отказ не этот. У
 * машины и вещи текст разный («Машина передана…» / «Вещь передана…»): род и слово в
 * немецком не совпадают.
 */
export function lockedRecordCode(message: string | null | undefined, kind: LockedKind = "vehicle"): string | null {
  const m = /(?<![A-Za-z0-9_])transferred_record_locked(?::([^\n]*))?/.exec(message ?? "");
  if (!m) return null;
  const key = kind === "vehicle" ? "lnkErr_transferred_record_locked" : "lnkErr_transferred_item_locked";
  const value = (m[1] ?? "").trim();
  return value ? `${key}:${value}` : key;
}
