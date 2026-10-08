// src/lib/import/inventory-rows.ts — что делать со строкой листа «Inventar».
//
// Спек 06.10, 6.1 п. 2, и спек 08.10 (инвентарь фирмы), § 7. Решение принимается
// здесь, без I/O: одно и то же правило работает в предпросмотре (роут разбора) и в
// записи (importAll), и проверяется тестом. Сервер готовит контекст — видимые
// вещи фирмы, номера, занятые в невидимых местах, дерево видимых мест, текущее
// состояние вещей — и отдаёт строки сюда.
//
// Правила:
//   • ключ строки — инвентарный номер (он на наклейке). Номер видимой вещи фирмы
//     ОБНОВЛЯЕТ её — как остальные листы импорта, — а не даёт ошибку;
//   • у существующей вещи меняются только описательные поля. Место, количество
//     и вид из файла игнорируются с предупреждением: место и количество меняют
//     функции с журналом и Inventursperre, вид не меняется вовсе;
//   • пустая ячейка ничего не стирает; совпавшее с базой не пишется — повторная
//     загрузка того же файла не плодит пустых «edited» в журнале;
//   • номер вещи в месте, которого человек не видит, — ошибка строки «номер занят
//     в фирме» (где — не говорим). Не обновление: RLS дал бы ноль строк без ошибки;
//   • место — «Локация · Комната» или одно слово (resolveImportPlace);
//   • повтор номера внутри файла — ошибка у второй строки;
//   • вид, категория и единица — код или подпись на любом из 6 языков;
//     непонятное — ошибка строки, а не молча «Прочее».
import { normalizeNumber, type ItemInput } from "@/lib/inventory/logic";
import { cleanPlaceName, prepareItemInput, prepareItemPatch, EDITABLE_ITEM_FIELDS } from "@/lib/inventory/input";
import { ITEM_INPUT_ERROR_KEYS } from "@/lib/inventory/error-keys";
import type { PlaceNode } from "@/lib/inventory/place-tree";
import type { ItemCategory, ItemKind, ItemStatus, ItemUnit } from "@/types/inventory";
import type { InventoryCandidate, InventoryPlanNote } from "./schema";
import { templateSheet, type TemplateColumn } from "./template-schema";
import { enumLookup, norm, parseNumber } from "./values";

/** Текущее состояние видимой вещи фирмы — для правки и для «то же самое, что в базе». */
export type CurrentItem = ItemInput & {
  id: string;
  status: ItemStatus;
  placeId: string;
  /** Полная подпись места («Potsdam · Склад»; у одной локации — «Склад»). */
  placeName: string;
};

/** Дерево видимых НЕархивных мест фирмы (`buildPlaceTree` без `opts`). */
export interface ImportPlaceTree {
  multiLocation: boolean;
  roots: PlaceNode[];
}

/** Комната, которую импорт заведёт: в месте-локации `parentPlaceId` локации `locationOrgId`. */
export interface RoomToCreate {
  locationOrgId: string;
  parentPlaceId: string;
  name: string;
}

/** Коды ошибок места (ключи словаря — INVENTORY_ERROR_KEYS / ITEM_INPUT_ERROR_KEYS). */
export type PlaceErrorCode = "place_ambiguous" | "location_unknown" | "place_needs_location" | "place_name_invalid";

export type PlaceResolution = { placeId: string } | { createRoom: RoomToCreate } | { error: PlaceErrorCode };

export interface InventoryRowContext {
  /** numberKey(номер) → id видимой вещи фирмы (вместе со списанными). */
  existing: Map<string, string>;
  /** numberKey номеров, занятых в фирме в местах, которых человек не видит. */
  hidden: Set<string>;
  /** Видимые неархивные места фирмы деревом. */
  tree: ImportPlaceTree;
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
  /** create: место. id известного; null — завести комнату `createRoom`. */
  placeId?: string | null;
  createRoom?: RoomToCreate;
}

/** Ключ сравнения номеров: как уникальный индекс базы — lower(номер) после обрезки. */
export function numberKey(raw: string): string {
  return normalizeNumber(raw).toLowerCase();
}

/** Разделитель полной подписи места; в файле допустим с любыми пробелами вокруг. */
const PLACE_SEP = "·";

/** Ключ сравнения мест: без регистра и лишних пробелов, «A·B» = «A · B». */
export function placeKey(raw: string): string {
  return norm(raw.replace(/\s*·\s*/g, ` ${PLACE_SEP} `));
}

function flatten(nodes: PlaceNode[]): PlaceNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children)]);
}

function uniqueById(nodes: PlaceNode[]): PlaceNode[] {
  return [...new Map(nodes.map((n) => [n.id, n] as const)).values()];
}

/**
 * Место из ячейки «Ort» (спек 08.10, § 7):
 *   • полная подпись места («Potsdam · Склад», «Склад» у одной локации, «Гараж») —
 *     это место;
 *   • «Локация · Комната»: незнакомая локация — ошибка; незнакомая комната в
 *     известной локации — новая комната там;
 *   • одно слово: подпись места-локации, комната ровно одной видимой локации или
 *     общее место. Совпало несколько — ошибка «укажи локацию». Не совпало ничего —
 *     у фирмы с одной локацией новая комната головной (как раньше новое место), у
 *     фирмы с несколькими — ошибка: молча заведённое общее место увидели бы все.
 * Дерево — только видимые неархивные места; невидимую локацию человек назвать не
 * может (её нет в дереве — «незнакомая»).
 */
export function resolveImportPlace(cell: string, tree: ImportPlaceTree): PlaceResolution {
  const nodes = flatten(tree.roots);
  const target = placeKey(cell);

  const exact = uniqueById(nodes.filter((n) => placeKey(n.fullLabel) === target));
  if (exact.length === 1) return { placeId: exact[0].id };
  if (exact.length > 1) return { error: "place_ambiguous" };

  const locations = nodes.filter((n) => n.kind === "location");
  const room = (loc: PlaceNode, raw: string): PlaceResolution => {
    const key = placeKey(raw);
    const found = nodes.find((n) => n.kind === "room" && n.parent_place_id === loc.id && placeKey(n.name ?? "") === key);
    if (found) return { placeId: found.id };
    const name = cleanPlaceName(raw);
    if (name === null || !loc.location_org_id) return { error: "place_name_invalid" };
    return { createRoom: { locationOrgId: loc.location_org_id, parentPlaceId: loc.id, name } };
  };

  const at = cell.indexOf(PLACE_SEP);
  if (at >= 0) {
    const locKey = placeKey(cell.slice(0, at));
    const rest = cell.slice(at + 1).trim();
    const locs = locations.filter((l) => placeKey(l.label) === locKey);
    if (locs.length === 0) return { error: "location_unknown" };
    if (locs.length > 1) return { error: "place_ambiguous" };
    return rest === "" ? { placeId: locs[0].id } : room(locs[0], rest);
  }

  const matches = uniqueById(
    nodes.filter((n) => placeKey(n.kind === "location" ? n.label : (n.name ?? "")) === target),
  );
  if (matches.length === 1) return { placeId: matches[0].id };
  if (matches.length > 1) return { error: "place_ambiguous" };
  if (tree.multiLocation) return { error: "place_needs_location" };
  // Одна локация: незнакомое слово — комната головной.
  const head = locations[0];
  return head ? room(head, cell) : { error: "location_unknown" };
}

/** Коды ошибок строки, которых нет у формы вещи, → ключи словаря. */
export const INVENTORY_ERROR_KEYS: Record<string, string> = {
  number_duplicate_in_file: "invImpErrDuplicateInFile",
  number_taken_company: "invImpErrNumberTakenCompany",
  place_ambiguous: "invImpErrPlaceAmbiguous",
  location_unknown: "invImpErrLocationUnknown",
  place_needs_location: "invImpErrPlaceNeedsLocation",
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

/** Ключ словаря для кода ошибки строки. */
export function inventoryErrorKey(code: string): string {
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

  // Кто эта строка: видимая вещь фирмы, новая вещь или номер вещи, которой человек не видит.
  let itemId: string | undefined;
  const number: string | null = original;
  if (original !== null) {
    const key = numberKey(original);
    if (ctx.existing.has(key)) {
      itemId = ctx.existing.get(key);
    } else if (ctx.hidden.has(key)) {
      return fail("number_taken_company", "inventory_number", { number: original });
    }
  } else if (raw.record_id && [...ctx.existing.values()].includes(raw.record_id)) {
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

  if (itemId) return planUpdate(raw, ctx, itemId, number, described.values, kind, quantity);

  // ── Новая вещь ──
  if (!kind.ok) return fail("kind_unknown", "kind", { number });
  if (!quantity.ok) return fail("quantity_invalid", "quantity", { number });
  const placeText = text(raw.place);
  if (placeText === null) return fail("place_required", "place", { number });
  const place = resolveImportPlace(placeText, ctx.tree);
  if ("error" in place) return fail(place.error, "place", { number });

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
    legacy_label: null,
  };
  const checked = prepareItemInput(input);
  if (!checked.ok) return fail(checked.code, checked.field, { number });

  const warnings: string[] = [];
  if ("createRoom" in place) warnings.push("place_created");
  if (number === null) warnings.push("number_generated");
  return "createRoom" in place
    ? { action: "create", warnings, values: checked.value, number, placeId: null, createRoom: place.createRoom }
    : { action: "create", warnings, values: checked.value, number, placeId: place.placeId };
}

function planUpdate(
  raw: InventoryCandidate,
  ctx: InventoryRowContext,
  itemId: string,
  number: string | null,
  values: Partial<ItemInput>,
  kind: Mapped<ItemKind>,
  quantity: Num,
): InventoryRowResult {
  const now = ctx.current?.get(itemId);
  if (now?.status === "disposed") return fail("item_disposed", "inventory_number", { number, itemId });

  const warnings: string[] = [];
  const placeText = text(raw.place);
  if (placeText !== null && !(now && samePlace(placeText, now, ctx.tree))) warnings.push("place_ignored");
  if (raw.quantity != null && String(raw.quantity).trim() !== "") {
    if (!now || !quantity.ok || quantity.value !== now.quantity) warnings.push("quantity_ignored");
  }
  if (text(raw.kind) !== null && (!now || !kind.ok || kind.value !== now.kind)) warnings.push("kind_ignored");

  const patch: Partial<ItemInput> = { ...values };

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

/** Ячейка места называет то место, где вещь уже лежит (любым допустимым написанием). */
function samePlace(cell: string, now: CurrentItem, tree: ImportPlaceTree): boolean {
  if (placeKey(cell) === placeKey(now.placeName)) return true;
  const place = resolveImportPlace(cell, tree);
  return "placeId" in place && place.placeId === now.placeId;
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
