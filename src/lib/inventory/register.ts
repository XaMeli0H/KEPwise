// Реестр «Инвентаря»: фильтр списка и слепой остаток. Без I/O — проверяется
// тестом; чтение из базы — query.ts.
import type { ItemCategory, ItemKind, ItemStatus } from "@/types/inventory";

/**
 * Фильтр реестра (чипы и поиск экрана, спек 8).
 * `status`: рабочий список — действующие и пропавшие (по умолчанию); списанные —
 * отдельным чипом, они остаются в реестре 10 лет.
 */
export interface RegisterFilter {
  status?: "working" | "disposed";
  kind?: ItemKind | null;
  category?: ItemCategory | null;
  placeId?: string | null;
  /** «Мало»: вещь по количеству ниже минимума. */
  low?: boolean;
  /** «Пропала». */
  missing?: boolean;
  /** «Без наклейки»: отметки «Наклейки наклеены» нет. */
  noLabel?: boolean;
  /** Поиск по названию, номеру, серийному и тексту старой наклейки. */
  q?: string | null;
}

/** Поля, по которым решает фильтр. */
export interface FilterableItem {
  kind: ItemKind;
  category: ItemCategory;
  status: ItemStatus;
  place_id: string;
  name: string;
  inventory_number: string;
  serial_number: string | null;
  legacy_label: string | null;
  label_applied_at: string | null;
  belowMinimum: boolean;
}

/** Статусы, которые читает база для этого фильтра. */
export function statusesFor(filter: RegisterFilter): ItemStatus[] {
  return filter.status === "disposed" ? ["disposed"] : ["active", "missing"];
}

function fold(s: string): string {
  return s.toLocaleLowerCase("de").normalize("NFKD").replace(/\p{M}/gu, "");
}

export function matchesRegisterFilter(item: FilterableItem, filter: RegisterFilter): boolean {
  if (!statusesFor(filter).includes(item.status)) return false;
  if (filter.kind && item.kind !== filter.kind) return false;
  if (filter.category && item.category !== filter.category) return false;
  if (filter.placeId && item.place_id !== filter.placeId) return false;
  if (filter.low && !item.belowMinimum) return false;
  if (filter.missing && item.status !== "missing") return false;
  if (filter.noLabel && item.label_applied_at != null) return false;
  const q = fold((filter.q ?? "").trim());
  if (q) {
    const hay = [item.name, item.inventory_number, item.serial_number ?? "", item.legacy_label ?? ""].map(fold);
    if (!hay.some((h) => h.includes(q))) return false;
  }
  return true;
}

/**
 * Слепой счёт (спек 6.3, п. 2): пока открыт пересчёт с `blind_stock`, остаток
 * вещи по количеству из его снимка не показывается ни в реестре, ни в карточке —
 * иначе считающий сверит число с экраном, а не с полкой. Штучные не скрываются:
 * у них остаток всегда один.
 */
export function quantityHiddenFor(
  item: { kind: ItemKind },
  inOpenCount: boolean,
  openCountBlind: boolean,
): boolean {
  return item.kind === "stock" && inOpenCount && openCountBlind;
}
