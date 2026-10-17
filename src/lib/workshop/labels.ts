// i18n-ключи справочников мастерской. Отдельный модуль без "use client":
// импорт констант из клиентского модуля в серверную страницу превращает их
// в client reference (пустые значения) — эти карты нужны обеим сторонам.
import type { WorkshopItemCategory, WorkshopItemUnit } from "@/types/database";
import type { AppIconName } from "@/components/ui/app-icon";

export const WS_CATEGORY_KEY: Record<WorkshopItemCategory, string> = {
  tires: "wsCatTires",
  brakes: "wsCatBrakes",
  fluids: "wsCatFluids",
  filters: "wsCatFilters",
  chassis: "wsCatChassis",
  engine: "wsCatEngine",
  electrical: "wsCatElectrical",
  other: "wsCatOther",
  // Снятая «Расходники» (263): позиции перенесены в «Прочее» — и подпись та же.
  consumables: "wsCatOther",
};

/** Категория для показа и группировки: снятая «Расходники» — это «Прочее» (туда её перенесла 263). */
export function shownCategory(c: WorkshopItemCategory): WorkshopItemCategory {
  return c === "consumables" ? "other" : c;
}

export const WS_UNIT_KEY: Record<WorkshopItemUnit, string> = {
  pcs: "wsUnitPcs",
  set: "wsUnitSet",
  liter: "wsUnitLiter",
};

/** Иконка категории — визуальный якорь секции склада (в общем стиле набора). */
export const WS_CATEGORY_ICON: Record<WorkshopItemCategory, AppIconName> = {
  tires: "tire",
  brakes: "brake",
  fluids: "oil",
  filters: "filter",
  chassis: "car",
  engine: "belt",
  electrical: "zap",
  other: "more",
  consumables: "more",
};

/**
 * Почему пункт регламента (или счётчик «Общее ТО») не откатился — ключи словаря по коду базы.
 * Одна карта на карточку ремонта, карточку машины, список ремонтов и ассистента.
 */
const REPAIR_NOT_REVERTED_KEY: Record<string, string> = {
  moved_by_other: "repairNotRevertedMoved",
  point_missing: "repairNotRevertedMissing",
  counter_changed: "repairNotRevertedCounter",
};

/** Ключ словаря для причины; незнакомый код — общий текст, а не пустая строка. */
export function notRevertedKey(why: string): string {
  return REPAIR_NOT_REVERTED_KEY[why] ?? "repairNotRevertedOther";
}

/** Подписи этапов ремонта (общие для серверных и клиентских экранов ремонта). */
export const REPAIR_STAGE_KEY = {
  new: "repairStageNew",
  in_progress: "repairStageInProgress",
  done: "repairStageDone",
  cancelled: "repairStageCancelled",
} as const;
