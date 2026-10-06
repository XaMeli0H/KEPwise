// Чистая логика реестра «Инвентаря»: проверка полей вещи, номера, подсказки.
// Без обращений к базе — её зовут действия (Task 5), формы (Task 6) и импорт (Task 13).
// Пределы длин и формы вещи зеркалят CHECK из миграции 223.
import { todayIn } from "@/lib/i18n/datetime";
import {
  DISPOSAL_REASONS as DB_DISPOSAL_REASONS,
  ITEM_CATEGORIES,
  ITEM_UNITS,
  type InventoryEvent,
  type InventoryItem,
  type ItemCategory,
  type ItemCondition,
  type ItemKind,
  type ItemUnit,
} from "@/types/inventory";

/** Значения в порядке показа (совпадают с порядком в базе). */
export const UNITS = ITEM_UNITS;
export const CATEGORIES = ITEM_CATEGORIES;
export const DISPOSAL_REASONS = DB_DISPOSAL_REASONS;

/** Описательные поля вещи: форма и импорт. Место, статус и списание сюда не входят. */
export interface ItemInput {
  kind: ItemKind;
  name: string;
  inventory_number: string | null;
  category: ItemCategory;
  manufacturer: string | null;
  model: string | null;
  serial_number: string | null;
  place_detail: string | null;
  condition: ItemCondition;
  unit: ItemUnit;
  quantity: number | null;
  min_quantity: number | null;
  purchased_on: string | null;
  unit_cost_net: number | null;
  supplier: string | null;
  invoice_number: string | null;
  warranty_until: string | null;
  note: string | null;
  legacy_label: string | null;
}

export type ValidationResult =
  | { ok: true; value: ItemInput }
  | { ok: false; code: string; field: string };

const NAME_MAX = 120;
const NUMBER_MAX = 40;
/** Необязательные текстовые поля и их пределы из CHECK 223. */
const TEXT_LIMITS = {
  manufacturer: 80,
  model: 80,
  serial_number: 80,
  place_detail: 80,
  supplier: 120,
  invoice_number: 80,
  note: 1000,
  legacy_label: 80,
} as const;

/** Обрезка пробелов, внутренние пробелы → один; регистр сохраняется. */
export function normalizeNumber(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/** «S-» + «17» → «S-17»; если префикс уже есть, второй раз не добавляется. */
export function prefixNumber(prefix: string, number: string): string {
  return prefix !== "" && number.startsWith(prefix) ? number : `${prefix}${number}`;
}

function textOrNull(v: string | null | undefined): string | null {
  if (v == null) return null;
  const t = v.trim();
  return t === "" ? null : t;
}

function fail(code: string, field: string): ValidationResult {
  return { ok: false, code, field };
}

export function validateItemInput(input: ItemInput): ValidationResult {
  const name = input.name.trim();
  if (name === "") return fail("name_required", "name");
  if (name.length > NAME_MAX) return fail("name_too_long", "name");

  const numberText = textOrNull(input.inventory_number);
  const inventory_number = numberText === null ? null : normalizeNumber(numberText);
  if (inventory_number !== null && inventory_number.length > NUMBER_MAX) {
    return fail("number_too_long", "inventory_number");
  }

  const texts = {} as Record<keyof typeof TEXT_LIMITS, string | null>;
  for (const field of Object.keys(TEXT_LIMITS) as (keyof typeof TEXT_LIMITS)[]) {
    const v = textOrNull(input[field]);
    if (v !== null && v.length > TEXT_LIMITS[field]) return fail("field_too_long", field);
    texts[field] = v;
  }

  if (input.unit_cost_net != null && input.unit_cost_net < 0) return fail("cost_negative", "unit_cost_net");
  if (input.quantity != null && input.quantity < 0) return fail("quantity_negative", "quantity");
  if (input.min_quantity != null && input.min_quantity < 0) return fail("quantity_negative", "min_quantity");

  let quantity = input.quantity;
  if (input.kind === "piece") {
    // Штучная: ровно одна, без минимума, только штуки.
    if (quantity == null) quantity = 1;
    if (quantity !== 1) return fail("piece_quantity", "quantity");
    if (input.min_quantity != null) return fail("piece_quantity", "min_quantity");
    if (input.unit !== "pcs") return fail("piece_quantity", "unit");
  } else {
    if (texts.serial_number !== null) return fail("stock_serial", "serial_number");
    if (quantity == null) return fail("stock_quantity_required", "quantity");
  }

  return {
    ok: true,
    value: { ...input, ...texts, name, inventory_number, quantity },
  };
}

/** Вещь по количеству ниже минимума. Списанные и штучные не в счёт. */
export function belowMinimum(
  item: Pick<InventoryItem, "kind" | "quantity" | "min_quantity" | "status">,
): boolean {
  return (
    item.kind === "stock" &&
    item.status === "active" &&
    item.min_quantity != null &&
    item.quantity < item.min_quantity
  );
}

/**
 * Приход / расход / поправка остатка — то же правило, что у inventory_book_quantity
 * (224): приход прибавляет, расход вычитает, поправка задаёт новый остаток; число —
 * конечное, у прихода и расхода больше нуля; в минус уйти нельзя. Форма проверяет
 * этим ДО отправки, чтобы кнопка не обещала то, что база откажет.
 */
export function bookingCheck(
  kind: "in" | "out" | "correct",
  current: number,
  qty: number,
): { after: number | null; error: "invErrQuantityInvalid" | "invErrQuantityNegative" | null } {
  if (!Number.isFinite(qty) || qty < 0 || (kind !== "correct" && qty === 0)) {
    return { after: null, error: "invErrQuantityInvalid" };
  }
  const after = kind === "in" ? current + qty : kind === "out" ? current - qty : qty;
  return { after, error: after < 0 ? "invErrQuantityNegative" : null };
}

/** Подсказка для налогового учёта по цене нетто за единицу (только штучные, только подсказка). */
export function valueClassHint(
  item: Pick<InventoryItem, "kind" | "unit_cost_net">,
): "le250" | "gwg" | "over800" | null {
  if (item.kind !== "piece" || item.unit_cost_net == null) return null;
  if (item.unit_cost_net <= 250) return "le250";
  if (item.unit_cost_net <= 800) return "gwg";
  return "over800";
}

/** «Сегодня» в поясе компании — дата события по умолчанию. */
export function defaultOccurredOn(tz: string, now?: Date): string {
  return todayIn(tz, now);
}

/** Удалить можно, пока в журнале только создание и правки и нет живых строк пересчёта. */
export function canDeleteItem(events: Pick<InventoryEvent, "kind">[], liveCountLines: number): boolean {
  return liveCountLines === 0 && events.every((e) => e.kind === "created" || e.kind === "edited");
}
