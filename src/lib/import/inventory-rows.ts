// src/lib/import/inventory-rows.ts — что делать со строкой листа «Inventar».
//
// Спек 06.10, 6.1 п. 2. Решение принимается здесь, без I/O: одно и то же правило
// работает в предпросмотре (роут разбора) и в записи (importAll), и проверяется
// тестом. Сервер готовит контекст — номера этой локации, номера других локаций
// фирмы, места, текущее состояние вещей — и отдаёт строки сюда.
//
// Правила:
//   • ключ строки — инвентарный номер (он на наклейке). Номер этой локации
//     ОБНОВЛЯЕТ вещь — как остальные листы импорта, — а не даёт ошибку;
//   • у существующей вещи меняются только описательные поля. Место, количество
//     и вид из файла игнорируются с предупреждением: место и количество меняют
//     функции с журналом и Inventursperre, вид не меняется вовсе;
//   • пустая ячейка ничего не стирает; совпавшее с базой не пишется — повторная
//     загрузка того же файла не плодит пустых «edited» в журнале;
//   • номер другой локации фирмы — ошибка с названием локации (если человек её
//     видит). Префикс локации («S-») по желанию превращает «17» в «S-17», а
//     исходный текст уходит в legacy_label;
//   • повтор номера внутри файла — ошибка у второй строки;
//   • вид, категория и единица — код или подпись на любом из 6 языков;
//     непонятное — ошибка строки, а не молча «Прочее».
import { normalizeNumber, prefixNumber, type ItemInput } from "@/lib/inventory/logic";
import { cleanPlaceName, prepareItemInput, prepareItemPatch, EDITABLE_ITEM_FIELDS } from "@/lib/inventory/input";
import { ITEM_INPUT_ERROR_KEYS } from "@/lib/inventory/error-keys";
import type { ItemCategory, ItemKind, ItemStatus, ItemUnit } from "@/types/inventory";
import type { InventoryCandidate, InventoryPlanNote } from "./schema";
import { templateSheet, type TemplateColumn } from "./template-schema";
import { enumLookup, norm, parseNumber } from "./values";

/** Текущее состояние вещи этой локации — для правки и для «то же самое, что в базе». */
export type CurrentItem = ItemInput & { id: string; status: ItemStatus; placeName: string };

export interface InventoryRowContext {
  /** numberKey(номер) → id вещи этой локации (вместе со списанными). */
  existingHere: Map<string, string>;
  /** numberKey(номер) → название локации, где номер занят; "" — человек её не видит. */
  existingElsewhere: Map<string, string>;
  /** placeKey(имя) → id неархивного места этой локации. */
  places: Map<string, string>;
  /** Префикс локации для номеров, занятых в другой локации; null — без префикса. */
  prefix: string | null;
  /** id → текущее состояние. Без него правка не сверяется с базой (только предпросмотр). */
  current?: Map<string, CurrentItem>;
  /** Номера, уже встреченные выше в файле (planInventoryRows ведёт его сам). */
  seen?: Set<string>;
}

export interface InventoryRowResult {
  action: "create" | "update" | "error";
  /** Код ошибки строки; ключ словаря — inventoryErrorKey. */
  code?: string;
  field?: string;
  /** Коды предупреждений; ключ словаря — INVENTORY_WARNING_KEYS. */
  warnings: string[];
  /**
   * create — полный проверенный ItemInput; update — только изменённые
   * описательные поля (пусто — писать нечего).
   */
  values: Partial<ItemInput>;
  /** update: какую вещь. */
  itemId?: string;
  /** Номер, с которым вещь заводится или ищется; null — выдаст программа. */
  number?: string | null;
  /** Где занят номер (error number_taken_other_location); null — не называем. */
  location?: string | null;
  /** create: место. id известного; null — создать по `placeName`. */
  placeId?: string | null;
  placeName?: string | null;
}

/** Ключ сравнения номеров: как уникальный индекс базы — lower(номер) после обрезки. */
export function numberKey(raw: string): string {
  return normalizeNumber(raw).toLowerCase();
}

/** Ключ сравнения мест: без регистра и лишних пробелов. */
export function placeKey(raw: string): string {
  return norm(raw);
}

/** Коды ошибок строки, которых нет у формы вещи, → ключи словаря. */
export const INVENTORY_ERROR_KEYS: Record<string, string> = {
  number_duplicate_in_file: "invImpErrDuplicateInFile",
  number_taken_other_location: "invImpErrTakenOther",
  number_taken_other_hidden: "invImpErrTakenOtherHidden",
  kind_unknown: "invImpErrKindUnknown",
  category_unknown: "invImpErrCategoryUnknown",
  unit_unknown: "invImpErrUnitUnknown",
  place_required: "invImpErrPlaceRequired",
  item_disposed: "invErrItemDisposed",
};

export const INVENTORY_WARNING_KEYS: Record<string, string> = {
  place_ignored: "invImpWarnPlaceIgnored",
  quantity_ignored: "invImpWarnQuantityIgnored",
  kind_ignored: "invImpWarnKindIgnored",
  place_created: "invImpWarnPlaceCreated",
  number_generated: "invImpWarnNumberGenerated",
};

/**
 * Ключ словаря для кода ошибки строки. Номер другой локации — два текста:
 * с названием (`invImpErrTakenOther:{локация}`) и без, если человек её не видит.
 */
export function inventoryErrorKey(code: string, location?: string | null): string {
  if (code === "number_taken_other_location") {
    return location ? `${INVENTORY_ERROR_KEYS[code]}:${location}` : INVENTORY_ERROR_KEYS.number_taken_other_hidden;
  }
  return INVENTORY_ERROR_KEYS[code] ?? ITEM_INPUT_ERROR_KEYS[code] ?? "errValueUnsupported";
}

const SHEET = templateSheet("inventory")!;
const column = (key: string): TemplateColumn => SHEET.columns.find((c) => c.key === key)!;
const KIND = enumLookup(column("kind"));
const CATEGORY = enumLookup(column("category"));
const UNIT = enumLookup(column("unit"));

const text = (v: unknown): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

type Mapped<T> = { ok: true; value: T | null } | { ok: false };

function mapEnum<T extends string>(lookup: Map<string, string>, raw: unknown): Mapped<T> {
  const s = text(raw);
  if (s === null) return { ok: true, value: null };
  const v = lookup.get(norm(s));
  return v ? { ok: true, value: v as T } : { ok: false };
}

type Num = { ok: true; value: number | null } | { ok: false };

/** Число ячейки: разбор файла уже дал число; текст ещё раз читаем «12,5». */
function mapNumber(raw: unknown): Num {
  if (raw == null || (typeof raw === "string" && raw.trim() === "")) return { ok: true, value: null };
  const n = typeof raw === "number" ? raw : parseNumber(String(raw));
  return n == null ? { ok: false } : { ok: true, value: n };
}

const fail = (code: string, field: string, extra: Partial<InventoryRowResult> = {}): InventoryRowResult => ({
  action: "error",
  code,
  field,
  warnings: [],
  values: {},
  ...extra,
});

/** Описательные поля из строки: только заполненные. */
type Described = { values: Partial<ItemInput>; error?: InventoryRowResult };

function describe(raw: InventoryCandidate): Described {
  const values: Partial<ItemInput> = {};
  const name = text(raw.name);
  if (name !== null) values.name = name;
  const category = mapEnum<ItemCategory>(CATEGORY, raw.category);
  if (!category.ok) return { values, error: fail("category_unknown", "category") };
  if (category.value) values.category = category.value;
  const unit = mapEnum<ItemUnit>(UNIT, raw.unit);
  if (!unit.ok) return { values, error: fail("unit_unknown", "unit") };
  if (unit.value) values.unit = unit.value;
  for (const field of ["min_quantity", "unit_cost_net"] as const) {
    const n = mapNumber(raw[field]);
    if (!n.ok) return { values, error: fail("quantity_invalid", field) };
    if (n.value !== null) values[field] = n.value;
  }
  for (const field of [
    "place_detail", "serial_number", "manufacturer", "model", "purchased_on",
    "supplier", "invoice_number", "warranty_until", "note",
  ] as const) {
    const v = text(raw[field]);
    if (v !== null) values[field] = v;
  }
  return { values };
}

/** Одна строка. `ctx.seen` (если есть) помнит номера выше по файлу и пополняется. */
export function parseInventoryRow(raw: InventoryCandidate, ctx: InventoryRowContext): InventoryRowResult {
  const written = text(raw.inventory_number);
  const original = written === null ? null : normalizeNumber(written);

  // Кто эта строка: вещь этой локации, новая вещь или номер чужой локации.
  let itemId: string | undefined;
  let number: string | null = original;
  let legacy: string | null = null;
  if (original !== null) {
    const key = numberKey(original);
    if (ctx.existingHere.has(key)) {
      itemId = ctx.existingHere.get(key);
    } else if (ctx.existingElsewhere.has(key)) {
      const prefix = text(ctx.prefix);
      const location = ctx.existingElsewhere.get(key) || null;
      if (!prefix) return fail("number_taken_other_location", "inventory_number", { location, number: original });
      number = prefixNumber(prefix, original);
      legacy = original;
      const prefixed = numberKey(number);
      if (ctx.existingHere.has(prefixed)) {
        itemId = ctx.existingHere.get(prefixed);
      } else if (ctx.existingElsewhere.has(prefixed)) {
        return fail("number_taken_other_location", "inventory_number", {
          location: ctx.existingElsewhere.get(prefixed) || null,
          number,
        });
      }
    }
  } else if (raw.record_id && [...ctx.existingHere.values()].includes(raw.record_id)) {
    // Номер в ячейке стёрли, а строка — из нашей выгрузки: обновляем её вещь.
    itemId = raw.record_id;
  }

  if (number !== null) {
    const key = numberKey(number);
    if (ctx.seen?.has(key)) return fail("number_duplicate_in_file", "inventory_number", { number });
    ctx.seen?.add(key);
  }

  const described = describe(raw);
  if (described.error) return { ...described.error, number };
  const kind = mapEnum<ItemKind>(KIND, raw.kind);
  const quantity = mapNumber(raw.quantity);

  if (itemId) return planUpdate(raw, ctx, itemId, number, legacy, described.values, kind, quantity);

  // ── Новая вещь ──
  if (!kind.ok) return fail("kind_unknown", "kind", { number });
  if (!quantity.ok) return fail("quantity_invalid", "quantity", { number });
  const placeText = text(raw.place);
  if (placeText === null) return fail("place_required", "place", { number });
  const placeName = cleanPlaceName(placeText);
  if (placeName === null) return fail("place_name_invalid", "place", { number });
  const placeId = ctx.places.get(placeKey(placeName)) ?? null;

  const v = described.values;
  // Вид не указан: количество не 1, единица не «штуки» или минимум — это вещь
  // по количеству; иначе штучная (как форма по умолчанию).
  const inferred: ItemKind =
    (quantity.value != null && quantity.value !== 1) || (v.unit && v.unit !== "pcs") || v.min_quantity != null
      ? "stock"
      : "piece";
  const input: ItemInput = {
    kind: kind.value ?? inferred,
    name: v.name ?? "",
    inventory_number: number,
    category: v.category ?? "other",
    manufacturer: v.manufacturer ?? null,
    model: v.model ?? null,
    serial_number: v.serial_number ?? null,
    place_detail: v.place_detail ?? null,
    condition: "good",
    unit: v.unit ?? "pcs",
    quantity: quantity.value,
    min_quantity: v.min_quantity ?? null,
    purchased_on: v.purchased_on ?? null,
    unit_cost_net: v.unit_cost_net ?? null,
    supplier: v.supplier ?? null,
    invoice_number: v.invoice_number ?? null,
    warranty_until: v.warranty_until ?? null,
    note: v.note ?? null,
    legacy_label: legacy,
  };
  const checked = prepareItemInput(input);
  if (!checked.ok) return fail(checked.code, checked.field, { number });

  const warnings: string[] = [];
  if (placeId === null) warnings.push("place_created");
  if (number === null) warnings.push("number_generated");
  return { action: "create", warnings, values: checked.value, number, placeId, placeName };
}

function planUpdate(
  raw: InventoryCandidate,
  ctx: InventoryRowContext,
  itemId: string,
  number: string | null,
  legacy: string | null,
  values: Partial<ItemInput>,
  kind: Mapped<ItemKind>,
  quantity: Num,
): InventoryRowResult {
  const now = ctx.current?.get(itemId);
  if (now?.status === "disposed") return fail("item_disposed", "inventory_number", { number, itemId });

  const warnings: string[] = [];
  const placeText = text(raw.place);
  if (placeText !== null && (!now || placeKey(placeText) !== placeKey(now.placeName))) warnings.push("place_ignored");
  if (raw.quantity != null && String(raw.quantity).trim() !== "") {
    if (!now || !quantity.ok || quantity.value !== now.quantity) warnings.push("quantity_ignored");
  }
  if (text(raw.kind) !== null && (!now || !kind.ok || kind.value !== now.kind)) warnings.push("kind_ignored");

  const patch: Partial<ItemInput> = { ...values };
  // Префикс на повторной загрузке: старый номер — текст старой наклейки.
  if (legacy !== null) patch.legacy_label = legacy;

  if (!now) {
    // Без текущего состояния (предпросмотр без базы) сверить не с чем: отдаём
    // заполненное, проверку целиком сделает запись.
    return { action: "update", warnings, values: patch, itemId, number };
  }
  const checked = prepareItemPatch(now, patch);
  if (!checked.ok) return fail(checked.code, checked.field, { number, itemId });
  // Пишем только то, что отличается: повтор того же файла — ноль правок.
  const changed: Partial<ItemInput> = {};
  for (const field of EDITABLE_ITEM_FIELDS) {
    if (!(field in checked.changes)) continue;
    const next = (checked.changes as Record<string, unknown>)[field];
    const before = (now as unknown as Record<string, unknown>)[field];
    if (!same(next, before)) (changed as Record<string, unknown>)[field] = next;
  }
  return { action: "update", warnings, values: changed, itemId, number };
}

function same(a: unknown, b: unknown): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b);
  return String(a) === String(b);
}

/** Все строки файла по порядку: повтор номера — ошибка у второй. */
export function planInventoryRows(rows: InventoryCandidate[], ctx: InventoryRowContext): InventoryRowResult[] {
  const shared: InventoryRowContext = { ...ctx, seen: new Set(ctx.seen ?? []) };
  return rows.map((row) => parseInventoryRow(row, shared));
}

/** Пометка для предпросмотра. */
export function planNote(r: InventoryRowResult): InventoryPlanNote {
  return {
    action: r.action,
    ...(r.code ? { code: r.code } : {}),
    warnings: r.warnings,
    number: r.number ?? null,
    ...(r.code === "number_taken_other_location" ? { location: r.location ?? null } : {}),
  };
}

/**
 * Строка INSERT новой вещи. Набор колонок у всех строк ОДИН И ТОТ ЖЕ: пачка
 * однородна, и PostgREST не подставит NULL туда, где в другой строке было
 * значение (грабли AGENTS.md). Пустой номер — null: номер выдаст триггер 223.
 */
export function insertValues(orgId: string, placeId: string, v: Partial<ItemInput>): Record<string, unknown> {
  return {
    organization_id: orgId,
    place_id: placeId,
    kind: v.kind ?? "piece",
    name: v.name ?? "",
    inventory_number: v.inventory_number ?? null,
    category: v.category ?? "other",
    manufacturer: v.manufacturer ?? null,
    model: v.model ?? null,
    serial_number: v.serial_number ?? null,
    place_detail: v.place_detail ?? null,
    condition: v.condition ?? "good",
    unit: v.unit ?? "pcs",
    quantity: v.quantity ?? 1,
    min_quantity: v.min_quantity ?? null,
    purchased_on: v.purchased_on ?? null,
    unit_cost_net: v.unit_cost_net ?? null,
    supplier: v.supplier ?? null,
    invoice_number: v.invoice_number ?? null,
    warranty_until: v.warranty_until ?? null,
    note: v.note ?? null,
    legacy_label: v.legacy_label ?? null,
  };
}
