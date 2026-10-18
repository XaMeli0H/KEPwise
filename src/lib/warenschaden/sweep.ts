// src/lib/warenschaden/sweep.ts — чистая часть ночного крона «ohne Folgen».
import type { WarenschadenStatus } from "@/types/database";

const DAY_MS = 86_400_000;

/**
 * Ожидаемые требования, чьи часы истекли: `created_at <= now − days`. Граница включается —
 * ровно `days` дней без бумаги и есть «срок вышел». Часы идут от `created_at` (п. 11 спека:
 * клиент задним числом его не задаёт, триггер 267).
 */
export function expiredExpected(
  rows: readonly { id: string; status: WarenschadenStatus; created_at: string }[],
  now: Date,
  days: number,
): string[] {
  const cutoff = now.getTime() - days * DAY_MS;
  return rows
    .filter((r) => r.status === "expected" && new Date(r.created_at).getTime() <= cutoff)
    .map((r) => r.id);
}

/**
 * Какие жалобы переводить в `no_consequence` (п. 1 спека): только те, у которых
 * закрытое `expected` — единственное требование. `counts` — число требований жалобы
 * любого статуса. Статус самой жалобы (`lost`) проверяет запрос обновления.
 */
export function complaintsToClose(
  closed: readonly { id: string; complaint_id: string | null }[],
  counts: ReadonlyMap<string, number>,
): { claimId: string; complaintId: string }[] {
  return closed
    .filter((c) => c.complaint_id != null && counts.get(c.complaint_id) === 1)
    .map((c) => ({ claimId: c.id, complaintId: c.complaint_id! }));
}
