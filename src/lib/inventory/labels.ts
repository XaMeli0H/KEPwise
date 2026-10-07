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
  transferred: "invDispTransferred",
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
  transferred_out: "invEvTransferredOut",
  transferred_in: "invEvTransferredIn",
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

/** Формы единицы при числе (CLDR: `one:…;few:…;many:…;other:…`, одна форма — без категорий). */
export const INV_UNIT_FORMS_KEY: Record<ItemUnit, string> = {
  pcs: "invUnitFormsPcs",
  pack: "invUnitFormsPack",
  box: "invUnitFormsBox",
  ream: "invUnitFormsReam",
  pair: "invUnitFormsPair",
  set: "invUnitFormsSet",
  roll: "invUnitFormsRoll",
  liter: "invUnitFormsLiter",
  kg: "invUnitFormsKg",
};

/**
 * Единица, согласованная с числом: «5 наборов», «1,5 рулона», «2 Rollen» —
 * вместо «5 набор». Категорию выбирает Intl.PluralRules локали, формы — в
 * словаре (`INV_UNIT_FORMS_KEY`). `tr` — переводчик зрителя (`t` клиента или
 * `(k) => t(locale, k)` на сервере).
 */
export function unitWord(n: number, unit: ItemUnit, locale: string, tr: (key: string) => string): string {
  const raw = tr(INV_UNIT_FORMS_KEY[unit]);
  const forms = new Map<string, string>();
  for (const part of raw.split(";")) {
    const i = part.indexOf(":");
    if (i > 0) forms.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
    else if (part.trim()) forms.set("other", part.trim());
  }
  let category = "other";
  try {
    category = new Intl.PluralRules(intlLocale(locale)).select(n);
  } catch {
    // нет правил локали — общая форма
  }
  return forms.get(category) ?? forms.get("other") ?? tr(INV_UNIT_KEY[unit]);
}

/** «5 наборов»: число в формате локали и согласованная единица. */
export function qtyWithUnit(n: number, unit: ItemUnit, locale: string, tr: (key: string) => string): string {
  return `${formatQty(n, locale)} ${unitWord(n, unit, locale, tr)}`;
}

/** Цена в евро: всегда две цифры после запятой. */
export function formatEuro(n: number, locale = "de"): string {
  return `${new Intl.NumberFormat(intlLocale(locale), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} €`;
}
