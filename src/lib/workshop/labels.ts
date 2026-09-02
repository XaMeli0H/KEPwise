// i18n-ключи справочников мастерской. Отдельный модуль без "use client":
// импорт констант из клиентского модуля в серверную страницу превращает их
// в client reference (пустые значения) — эти карты нужны обеим сторонам.
import type { WorkshopItemCategory, WorkshopItemUnit } from "@/types/database";

export const WS_CATEGORY_KEY: Record<WorkshopItemCategory, string> = {
  tires: "wsCatTires",
  brakes: "wsCatBrakes",
  fluids: "wsCatFluids",
  filters: "wsCatFilters",
  consumables: "wsCatConsumables",
  other: "wsCatOther",
};

export const WS_UNIT_KEY: Record<WorkshopItemUnit, string> = {
  pcs: "wsUnitPcs",
  set: "wsUnitSet",
  liter: "wsUnitLiter",
};
