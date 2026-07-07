// Чистая логика пакетной загрузки жалоб по фото: валидация карточки перед
// записью и поиск дублей по номеру посылки. Без I/O (правило проекта).
import type { ComplaintType } from "@/types/database";

export type BatchCardData = {
  parcelNumber: string;
  occurredOn: string;
  type: ComplaintType;
  description: string;
  value: number;
  driverId: string | null;
  comment: string;
};

const TYPES: ComplaintType[] = ["damage", "loss", "delay", "other"];

/** Список невалидных полей ([] — карточку можно вносить). */
export function validateCard(c: BatchCardData): (keyof BatchCardData)[] {
  const bad: (keyof BatchCardData)[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.occurredOn)) bad.push("occurredOn");
  if (!TYPES.includes(c.type)) bad.push("type");
  if (!c.description.trim()) bad.push("description");
  if (!Number.isFinite(c.value) || c.value < 0) bad.push("value");
  return bad;
}

/**
 * ID карточек с подозрением на дубль: номер посылки повторяется внутри пачки
 * или уже есть в базе. Пустые номера дублями не считаются.
 */
export function duplicateParcels(
  cards: { id: string; parcelNumber: string }[],
  existing: Set<string>,
): Set<string> {
  const seen = new Map<string, string[]>();
  for (const c of cards) {
    const n = c.parcelNumber.trim();
    if (!n) continue;
    seen.set(n, [...(seen.get(n) ?? []), c.id]);
  }
  const dup = new Set<string>();
  for (const [n, ids] of seen) {
    if (ids.length > 1 || existing.has(n)) ids.forEach((id) => dup.add(id));
  }
  return dup;
}
