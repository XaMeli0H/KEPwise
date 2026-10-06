// i18n-ключи справочников «Инвентаря». Отдельный модуль без "use client":
// импорт констант из клиентского модуля в серверную страницу превращает их в
// client reference (пустые значения) — эти карты нужны обеим сторонам.
import { intlLocale } from "@/lib/i18n/datetime";
import type {
  DisposalReason,
  InventoryEventKind,
  ItemCategory,
  ItemCondition,
  ItemKind,
  ItemStatus,
  ItemUnit,
} from "@/types/inventory";

export const INV_KIND_KEY: Record<ItemKind, string> = {
  piece: "invKindPiece",
  stock: "invKindStock",
};

export const INV_CATEGORY_KEY: Record<ItemCategory, string> = {
  it: "invCatIt",
  office: "invCatOffice",
  furniture: "invCatFurniture",
  kitchen: "invCatKitchen",
  tools: "invCatTools",
  safety: "invCatSafety",
  workwear: "invCatWorkwear",
  consumables: "invCatConsumables",
  other: "invCatOther",
};

export const INV_UNIT_KEY: Record<ItemUnit, string> = {
  pcs: "invUnitPcs",
  pack: "invUnitPack",
  box: "invUnitBox",
  ream: "invUnitReam",
  pair: "invUnitPair",
  set: "invUnitSet",
  roll: "invUnitRoll",
  liter: "invUnitLiter",
  kg: "invUnitKg",
};

export const INV_CONDITION_KEY: Record<ItemCondition, string> = {
  good: "invCondGood",
  worn: "invCondWorn",
  defect: "invCondDefect",
};

export const INV_STATUS_KEY: Record<ItemStatus, string> = {
  active: "invStatusActive",
  missing: "invStatusMissing",
  disposed: "invStatusDisposed",
};

export const INV_DISPOSAL_KEY: Record<DisposalReason, string> = {
  sold: "invDispSold",
  scrapped: "invDispScrapped",
  defect: "invDispDefect",
  lost: "invDispLost",
  stolen: "invDispStolen",
  donated: "invDispDonated",
  other: "invDispOther",
};

export const INV_EVENT_KEY: Record<InventoryEventKind, string> = {
  created: "invEvCreated",
  edited: "invEvEdited",
  moved: "invEvMoved",
  relocated: "invEvRelocated",
  booked_in: "invEvBookedIn",
  booked_out: "invEvBookedOut",
  corrected: "invEvCorrected",
  counted: "invEvCounted",
  marked_missing: "invEvMarkedMissing",
  found: "invEvFound",
  disposed: "invEvDisposed",
  restored: "invEvRestored",
};

/** Подсказка GWG по цене нетто за единицу — только у штучных (спек 9). */
export const INV_VALUE_CLASS_KEY: Record<"le250" | "gwg" | "over800", string> = {
  le250: "invGwgLe250",
  gwg: "invGwgUpTo800",
  over800: "invGwgOver800",
};

/** Количество в формате локали: дробная часть (до сотых) — только если она есть. */
export function formatQty(n: number, locale = "de"): string {
  return new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 2 }).format(n);
}

/** Цена в евро: всегда две цифры после запятой. */
export function formatEuro(n: number, locale = "de"): string {
  return `${new Intl.NumberFormat(intlLocale(locale), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} €`;
}
