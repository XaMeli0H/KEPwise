// Вход действий «Инвентаря»: то, что пришло из формы, — до базы.
//
// `validateItemInput` (logic.ts) проверяет смысл полей. Здесь — то, что форма
// может прислать мимо смысла, и что база иначе отвергла бы безымянным кодом:
//   • NaN, Infinity и числа больше numeric(12,2) — `quantity_invalid`
//     (сравнение `NaN < 0` ложно, и проверка «не отрицательное» его пропускала);
//   • пустая строка в дате — это «нет даты» (null), а не ошибка 22007;
//   • значение не из списка (вид, категория, состояние, единица) — иначе CHECK
//     базы ответил бы 23514, а его общий текст говорит про даты;
//   • правка: вид не меняется, количество — только приходом/расходом.
//
// Без I/O: проверяется тестом.
import {
  ITEM_CATEGORIES,
  ITEM_CONDITIONS,
  ITEM_KINDS,
  ITEM_UNITS,
  type InventoryItem,
} from "@/types/inventory";
import { validateItemInput, type ItemInput, type ValidationResult } from "./logic";

/** Потолок numeric(12,2): 10 цифр до запятой. */
export const NUMERIC_LIMIT = 1e10;

const NUMBER_FIELDS = ["quantity", "min_quantity", "unit_cost_net"] as const;
const DATE_FIELDS = ["purchased_on", "warranty_until"] as const;
const TEXT_FIELDS = [
  "inventory_number", "manufacturer", "model", "serial_number", "place_detail",
  "supplier", "invoice_number", "note", "legacy_label",
] as const;

type Fail = { ok: false; code: string; field: string };

/** Число, которое база сохранит как есть: конечное и в пределах numeric(12,2). */
export function isStorableNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && Math.abs(v) < NUMERIC_LIMIT;
}

/** Настоящий календарный день «ГГГГ-ММ-ДД» (не 2026-02-30). */
export function isIsoDay(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
}

/**
 * Дата из формы: пусто → null; день → день; иначе `undefined` (ошибка).
 * Пробелы по краям не считаются ошибкой человека.
 */
export function cleanDay(v: unknown): string | null | undefined {
  if (v == null) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (t === "") return null;
  return isIsoDay(t) ? t : undefined;
}

/** Дата события (occurred_on): пусто → null — база поставит «сегодня в поясе фирмы». */
export function cleanOccurredOn(v: unknown): { ok: true; value: string | null } | Fail {
  const day = cleanDay(v);
  return day === undefined ? { ok: false, code: "date_invalid", field: "occurred_on" } : { ok: true, value: day };
}

function nullableText(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

/**
 * Полный вход формы → проверенный `ItemInput`. Пропущенные необязательные поля
 * (undefined с клиента) становятся null.
 */
export function prepareItemInput(raw: ItemInput): ValidationResult {
  if (!ITEM_KINDS.includes(raw.kind)) return { ok: false, code: "value_unsupported", field: "kind" };
  if (!ITEM_CATEGORIES.includes(raw.category)) return { ok: false, code: "value_unsupported", field: "category" };
  if (!ITEM_CONDITIONS.includes(raw.condition)) return { ok: false, code: "value_unsupported", field: "condition" };
  if (!ITEM_UNITS.includes(raw.unit)) return { ok: false, code: "value_unsupported", field: "unit" };

  const input: ItemInput = { ...raw, name: typeof raw.name === "string" ? raw.name : "" };
  for (const field of TEXT_FIELDS) input[field] = nullableText(raw[field]);

  for (const field of NUMBER_FIELDS) {
    const v = raw[field];
    if (v == null) {
      input[field] = null;
      continue;
    }
    if (!isStorableNumber(v)) return { ok: false, code: "quantity_invalid", field };
  }
  for (const field of DATE_FIELDS) {
    const day = cleanDay(raw[field]);
    if (day === undefined) return { ok: false, code: "date_invalid", field };
    input[field] = day;
  }
  return validateItemInput(input);
}

/** Описательные поля строки — как вход формы (для правки по частям). */
export function itemInputFromRow(row: InventoryItem): ItemInput {
  return {
    kind: row.kind,
    name: row.name,
    inventory_number: row.inventory_number,
    category: row.category,
    manufacturer: row.manufacturer,
    model: row.model,
    serial_number: row.serial_number,
    place_detail: row.place_detail,
    condition: row.condition,
    unit: row.unit,
    quantity: row.quantity == null ? null : Number(row.quantity),
    min_quantity: row.min_quantity == null ? null : Number(row.min_quantity),
    purchased_on: row.purchased_on,
    unit_cost_net: row.unit_cost_net == null ? null : Number(row.unit_cost_net),
    supplier: row.supplier,
    invoice_number: row.invoice_number,
    warranty_until: row.warranty_until,
    note: row.note,
    legacy_label: row.legacy_label,
  };
}

/** Колонки, которые правка пишет напрямую (столбцовое право UPDATE в 223). */
export const EDITABLE_ITEM_FIELDS = [
  "inventory_number", "legacy_label", "name", "category", "manufacturer", "model", "serial_number",
  "place_detail", "condition", "unit", "min_quantity", "purchased_on", "unit_cost_net", "supplier",
  "invoice_number", "warranty_until", "note",
] as const satisfies readonly (keyof ItemInput)[];

export type ItemChanges = Partial<Pick<ItemInput, (typeof EDITABLE_ITEM_FIELDS)[number]>>;

/**
 * Правка по частям: патч накладывается на текущее состояние, проверяется целиком
 * (у штучной без серийного не бывает, у вещи по количеству — с ним), а в базу
 * уходят только присланные описательные поля.
 *   • вид после создания не меняется — `kind_immutable`;
 *   • количество меняется приходом/расходом/поправкой — `quantity_via_booking`;
 *   • номер стереть нельзя: он на наклейке — `number_required`.
 */
export function prepareItemPatch(
  current: ItemInput,
  patch: Partial<ItemInput>,
): { ok: true; changes: ItemChanges } | Fail {
  const sent = Object.fromEntries(
    Object.entries(patch ?? {}).filter(([, v]) => v !== undefined),
  ) as Partial<ItemInput>;
  if (sent.kind !== undefined && sent.kind !== current.kind) {
    return { ok: false, code: "kind_immutable", field: "kind" };
  }
  // null — форма поле не трогала. Иное число: у вещи по количеству — только
  // приходом/расходом (журнал и Inventursperre), у штучной — всегда одна.
  const q = sent.quantity;
  if (q != null) {
    if (!isStorableNumber(q)) return { ok: false, code: "quantity_invalid", field: "quantity" };
    if (q !== current.quantity) {
      return {
        ok: false,
        code: current.kind === "stock" ? "quantity_via_booking" : "piece_quantity",
        field: "quantity",
      };
    }
  }
  const merged: ItemInput = { ...current, ...sent, kind: current.kind, quantity: current.quantity };
  const checked = prepareItemInput(merged);
  if (!checked.ok) return checked;
  if ("inventory_number" in sent && checked.value.inventory_number === null) {
    return { ok: false, code: "number_required", field: "inventory_number" };
  }
  const changes: ItemChanges = {};
  for (const field of EDITABLE_ITEM_FIELDS) {
    if (field in sent) (changes as Record<string, unknown>)[field] = checked.value[field];
  }
  return { ok: true, changes };
}

/** Название места: как CHECK 223 — 1–80 знаков после обрезки. */
export function cleanPlaceName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/\s+/g, " ");
  return name.length >= 1 && name.length <= 80 ? name : null;
}
