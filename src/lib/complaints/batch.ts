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
  /** Tour-Nr с бумаги; при записи тур находится или создаётся. */
  tourNumber: string;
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
 * Один и тот же номер посылки на двух бумагах: GLS печатает Referenz-Nr то с
 * хвостовой контрольной цифрой («43015589868 6»), то без («43015589868»).
 * Сравниваем только цифры; допускаем расхождение на одну хвостовую цифру,
 * если общая часть достаточно длинная, чтобы не склеить случайные номера.
 */
export function sameParcel(a: string, b: string): boolean {
  const da = a.replace(/\D/g, "");
  const db = b.replace(/\D/g, "");
  if (!da || !db) return false;
  if (da === db) return true;
  const [short, long] = da.length <= db.length ? [da, db] : [db, da];
  return short.length >= 8 && long.length - short.length === 1 && long.startsWith(short);
}

/**
 * Найти среди готовых карточек «партнёра» — вторую бумагу той же жалобы
 * (GLS печатает Task Report + Paketdaten с одним Referenz-Nr): совпадает
 * номер посылки (с точностью до контрольной цифры), а вес (Gewicht [kg])
 * либо совпадает, либо неизвестен у одной из бумаг. Разный вес = разные
 * посылки, не склеиваем.
 */
export function findSameComplaint<T extends { parcelNumber: string; weightKg?: number }>(
  cards: T[],
  next: { parcelNumber: string; weightKg?: number },
): T | undefined {
  if (!next.parcelNumber.trim()) return undefined;
  return cards.find((c) => {
    if (!sameParcel(c.parcelNumber, next.parcelNumber)) return false;
    if (c.weightKg != null && next.weightKg != null && Math.abs(c.weightKg - next.weightKg) > 0.01) {
      return false;
    }
    return true;
  });
}

type Extraction = { data: BatchCardData; missing: string[] };

/**
 * Слить данные двух бумаг одной жалобы: недостающее у одной берём у другой.
 * Дата — предпочитаем реально прочитанную (не подставленное «сегодня»),
 * тип — конкретный побеждает other, сумма — максимум, описания складываются.
 */
export function mergeExtractions(a: Extraction, b: Extraction): Extraction {
  const am = new Set(a.missing);
  const bm = new Set(b.missing);
  const occurredOn = !am.has("occurredOn")
    ? a.data.occurredOn
    : !bm.has("occurredOn")
      ? b.data.occurredOn
      : a.data.occurredOn;
  const type = a.data.type !== "other" ? a.data.type : b.data.type;
  const descParts = [a.data.description, b.data.description]
    .map((d) => d.trim())
    .filter((d) => d && d !== "—");
  const description = [...new Set(descParts)].join(" · ") || a.data.description;
  const commentParts = [a.data.comment, b.data.comment].map((c) => c.trim()).filter(Boolean);
  return {
    data: {
      parcelNumber: a.data.parcelNumber || b.data.parcelNumber,
      occurredOn,
      type,
      description,
      value: Math.max(a.data.value, b.data.value),
      driverId: a.data.driverId ?? b.data.driverId,
      tourNumber: a.data.tourNumber || b.data.tourNumber,
      comment: [...new Set(commentParts)].join(" · "),
    },
    missing: [...am].filter((k) => bm.has(k)),
  };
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

/**
 * Код отказа маршрута распознавания → ключ текста. «ИИ выключен для тебя» и
 * «ключ ИИ не настроен» — не «Не распозналось»: повтор тут не поможет, и
 * человек должен знать, к кому идти.
 */
export function photoErrorKey(code: unknown): string {
  switch (code) {
    case "ai_limit_reached":
      return "aiLimitReached";
    case "provider_limit":
      return "aiProviderLimit";
    case "ai_disabled":
      return "aiDisabledByOrg";
    case "forbidden":
      return "aiNoAccess";
    // «Все локации»: распознаёт и заводит жалобы только одна локация (C8, 08.10).
    case "allLocPickToEdit":
      return "allLocPickToEdit";
    case "not_configured":
    case "usage_unavailable":
      return "aiUnavailable";
    default:
      return "cbatchFail";
  }
}
