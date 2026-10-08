// Типы «Инвентаря» (Inventar) и пересчёта (Inventur) — миграции 223/224.
//
// Значения объединений зеркалят CHECK из 223 один в один; сверяет их
// `inventory.test.ts`. Добавил значение в базе — добавь здесь и в тесте не
// придётся ничего менять: он читает список из самой миграции.

export const ITEM_KINDS = ["piece", "stock"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const ITEM_CATEGORIES = [
  "it", "office", "furniture", "kitchen", "tools", "safety", "workwear", "consumables", "other",
] as const;
export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export const ITEM_CONDITIONS = ["good", "worn", "defect"] as const;
export type ItemCondition = (typeof ITEM_CONDITIONS)[number];

export const ITEM_STATUSES = ["active", "missing", "disposed"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const ITEM_UNITS = ["pcs", "pack", "box", "ream", "pair", "set", "roll", "liter", "kg"] as const;
export type ItemUnit = (typeof ITEM_UNITS)[number];

/**
 * Все значения CHECK базы. `transferred` (238) — «передана в связанную фирму»: её
 * ставит только функция передачи, из формы списания причина недоступна (база отвечает
 * `forbidden`), поэтому формы и действия берут MANUAL_DISPOSAL_REASONS.
 */
export const DISPOSAL_REASONS = [
  "sold", "scrapped", "defect", "lost", "stolen", "donated", "other", "transferred",
] as const;
export type DisposalReason = (typeof DISPOSAL_REASONS)[number];

/** Причины, которые человек выбирает сам в форме «Списать» (без `transferred`). */
export const MANUAL_DISPOSAL_REASONS = DISPOSAL_REASONS.filter(
  (r): r is Exclude<DisposalReason, "transferred"> => r !== "transferred",
);
export type ManualDisposalReason = (typeof MANUAL_DISPOSAL_REASONS)[number];

export const EVENT_KINDS = [
  "created", "edited", "moved", "relocated", "booked_in", "booked_out", "corrected",
  "counted", "marked_missing", "found", "disposed", "restored",
  // 238: вещь передана в связанную фирму / пришла из неё. Пишет только функция передачи.
  "transferred_out", "transferred_in",
] as const;
export type InventoryEventKind = (typeof EVENT_KINDS)[number];

export const COUNT_METHODS = ["stichtag", "verlegt", "permanent"] as const;
export type CountMethod = (typeof COUNT_METHODS)[number];

export const COUNT_STATUSES = ["counting", "review", "closed", "annulled"] as const;
export type CountStatus = (typeof COUNT_STATUSES)[number];

export const DIFFERENCE_REASONS = [
  "consumption", "booking_error", "misplaced", "lost", "stolen", "defect", "found_unbooked", "other",
] as const;
export type DifferenceReason = (typeof DIFFERENCE_REASONS)[number];

export const LINE_RESULTS = ["ok", "missing", "still_missing", "surplus", "moved", "found", "recorded"] as const;
export type LineResult = (typeof LINE_RESULTS)[number];

export type LineSource = "snapshot" | "added";
export type SignatureRole = "counter" | "leader";
export type SignatureStatus = "signed" | "voided" | "unable";
export type NumberSource = "own" | "generated";

/**
 * Вид места (240): место-локация (одно на локацию, без имени — подпись из локации),
 * комната места-локации или общее место фирмы без локации.
 */
export type InventoryPlaceKind = "location" | "room" | "shared";

/** Место «Инвентаря» фирмы (240: строки на головной организации). */
export interface InventoryPlace {
  id: string;
  /** Головная организация фирмы. */
  organization_id: string;
  kind: InventoryPlaceKind;
  /** Локация места (у location и room), у общего места — null. */
  location_org_id: string | null;
  /** Место-локация комнаты; у остальных — null. */
  parent_place_id: string | null;
  /** У места-локации — null: подпись берётся из локации. */
  name: string | null;
  note: string | null;
  archived_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Вещь реестра: штучная (piece) или по количеству (stock). Цена — нетто за единицу. */
export interface InventoryItem {
  id: string;
  organization_id: string;
  company_id: string;
  kind: ItemKind;
  inventory_number: string;
  number_source: NumberSource;
  legacy_label: string | null;
  name: string;
  category: ItemCategory;
  manufacturer: string | null;
  model: string | null;
  serial_number: string | null;
  place_id: string;
  place_detail: string | null;
  condition: ItemCondition;
  status: ItemStatus;
  unit: ItemUnit;
  quantity: number;
  min_quantity: number | null;
  purchased_on: string | null;
  unit_cost_net: number | null;
  supplier: string | null;
  invoice_number: string | null;
  warranty_until: string | null;
  note: string | null;
  photo_path: string | null;
  receipt_path: string | null;
  last_counted_at: string | null;
  last_count_id: string | null;
  label_applied_at: string | null;
  /** Код короткой ссылки QR (235): 8 знаков, ставит база, не меняется. */
  qr_code: string;
  disposed_on: string | null;
  disposal_reason: DisposalReason | null;
  disposal_note: string | null;
  disposal_proceeds_net: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Профиль принтера P-touch фирмы (головная организация, 235) для клиента: без organization_id и created_by (uuid аккаунта наружу не уходит). */
export interface InventoryLabelProfile {
  id: string;
  name: string;
  /** Ключ каталога ptouch-models; модель, убранная из каталога, остаётся строкой. */
  model: string;
  tape_mm: number;
  updated_at: string;
}

/** Событие журнала вещи (только дописывается). */
export interface InventoryEvent {
  id: string;
  organization_id: string;
  item_id: string;
  kind: InventoryEventKind;
  qty_delta: number | null;
  qty_after: number | null;
  from_place_id: string | null;
  from_place_name: string | null;
  to_place_id: string | null;
  to_place_name: string | null;
  from_org_id: string | null;
  from_org_name: string | null;
  to_org_id: string | null;
  to_org_name: string | null;
  count_id: string | null;
  reason: string | null;
  note: string | null;
  changes: Record<string, unknown> | null;
  occurred_on: string;
  created_by: string | null;
  created_at: string;
}

/** Пересчёт (Inventur): заголовок. */
export interface InventoryCount {
  id: string;
  organization_id: string;
  count_no: number;
  title: string;
  method: CountMethod;
  reference_date: string;
  /** null — вся локация. */
  place_ids: string[] | null;
  blind_stock: boolean;
  instruction: string;
  status: CountStatus;
  snapshot_on: string;
  started_at: string;
  started_by: string | null;
  started_by_name: string;
  review_started_at: string | null;
  leader_name: string | null;
  closed_at: string | null;
  closed_by: string | null;
  annulled_at: string | null;
  annulled_by: string | null;
  annul_reason: string | null;
  /** Пересчёт фирмы (240/242); false — пересчёт локации до 240. */
  company_wide: boolean;
  created_at: string;
  updated_at: string;
}

/** Строка снимка пересчёта. */
export interface InventoryCountLine {
  id: string;
  organization_id: string;
  count_id: string;
  line_no: number;
  item_id: string | null;
  source: LineSource;
  item_kind: ItemKind;
  inventory_number: string;
  item_name: string;
  serial_number: string | null;
  unit: ItemUnit;
  place_id: string | null;
  place_name: string | null;
  place_detail: string | null;
  expected_qty: number | null;
  expected_status: "active" | "missing" | null;
  difference_reason: DifferenceReason | null;
  resolution_note: string | null;
  apply_move: boolean;
  withdrawn_at: string | null;
  withdrawn_by: string | null;
  withdrawn_reason: string | null;
  same_as_line_id: string | null;
  counted_qty: number | null;
  difference: number | null;
  result: LineResult | null;
  created_at: string;
}

/** Отметка считающего (только дописывается; действует последняя по created_at, id). */
export interface InventoryCountEntry {
  id: string;
  organization_id: string;
  count_id: string;
  line_id: string;
  counted_qty: number;
  found_place_id: string | null;
  found_place_name: string | null;
  condition: ItemCondition | null;
  note: string | null;
  is_recount: boolean;
  correction_reason: string | null;
  counted_by: string | null;
  counter_name: string;
  device_recorded_at: string | null;
  created_at: string;
}

/** Подпись под протоколом пересчёта. */
export interface InventoryCountSignature {
  id: string;
  organization_id: string;
  count_id: string;
  role: SignatureRole;
  signer_user_id: string | null;
  captured_by: string | null;
  signer_name: string;
  signature_path: string | null;
  signed_at: string | null;
  status: SignatureStatus;
  unable_reason: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_at: string;
}
