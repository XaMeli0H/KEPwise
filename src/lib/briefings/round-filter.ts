// src/lib/briefings/round-filter.ts — фильтр «Только неподписавшие» на экране
// «Собрать подписи» и что сказать, когда список пуст (QA-8, 28.09).
//
// Фильтр включён по умолчанию, чтобы на 47 человек менеджер не листал уже
// подписанных. Но у закрытой/аннулированной ведомости неподписавших не бывает
// (закрыть можно только без pending), а у черновика без права их некому
// отмечать — там включённый фильтр давал пустой экран без объяснения.
import type { BriefingParticipantStatus } from "@/types/database";

interface Row {
  status: BriefingParticipantStatus;
}

/** Фильтр по умолчанию: только когда отмечать есть что и есть кому. */
export function defaultOnlyPending(editable: boolean, rows: readonly Row[]): boolean {
  return editable && rows.some((r) => r.status === "pending");
}

/**
 * Почему список пуст:
 *   • `no_participants` — живых строк нет («0 из 0»): пересобрать состав или удалить черновик;
 *   • `all_hidden` — фильтр прячет всех: неподписавших нет, есть «Показать всех»;
 *   • `null` — список не пуст (или пуст из-за поиска — поле поиска видно само).
 */
export function roundEmptyReason(
  rows: readonly Row[],
  onlyPending: boolean,
  visibleCount: number,
): "no_participants" | "all_hidden" | null {
  if (visibleCount > 0) return null;
  const alive = rows.filter((r) => r.status !== "voided");
  if (alive.length === 0) return "no_participants";
  if (onlyPending && !alive.some((r) => r.status === "pending")) return "all_hidden";
  return null;
}
