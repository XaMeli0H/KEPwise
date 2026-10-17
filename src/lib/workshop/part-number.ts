// Артикул позиции склада по умолчанию (решение владельца 16.10): префикс категории +
// счётчик, «REI-0001». Префиксы немецкие и одинаковые во всех языках — артикул пишут на
// коробке и в счёте, он не переводится. Номер лишь подставляется в форму новой позиции:
// человек вправе заменить его номером поставщика, правка позиции не перенумеровывает.
import { WORKSHOP_ITEM_CATEGORIES, type WorkshopItemCategory } from "@/types/database";

export const PART_NUMBER_PREFIX: Record<WorkshopItemCategory, string> = {
  tires: "REI", // Reifen
  brakes: "BRE", // Bremsen
  fluids: "OEL", // Öle
  filters: "FIL", // Filterelemente
  chassis: "FW", // Fahrwerk
  engine: "MOT", // Motor
  electrical: "ELK", // Elektrik
  other: "SON", // Sonstiges
  consumables: "SON", // снятая категория (263) — как «Прочее»
};

const PAD = 4;

/**
 * Следующий свободный номер для префикса: максимум числовых хвостов среди артикулов фирмы
 * вида «PREFIX-число» + 1, нулями до четырёх знаков. Считаем по префиксу, а не по категории:
 * позиция, перенесённая в другую категорию, свой номер не отдаёт. Номера поставщика
 * («SW-60», «0 986 494 123») счётчик не сбивают.
 */
export function nextPartNumber(prefix: string, existing: readonly string[]): string {
  const re = new RegExp(`^${prefix}-(\\d+)$`, "i");
  let max = 0;
  for (const raw of existing) {
    const m = re.exec(raw.trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(PAD, "0")}`;
}

/** Следующие номера для всех категорий, которые предлагает форма. */
export function nextPartNumbers(existing: readonly string[]): Partial<Record<WorkshopItemCategory, string>> {
  const out: Partial<Record<WorkshopItemCategory, string>> = {};
  for (const c of WORKSHOP_ITEM_CATEGORIES) out[c] = nextPartNumber(PART_NUMBER_PREFIX[c], existing);
  return out;
}
