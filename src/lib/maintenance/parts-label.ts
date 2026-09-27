// Сводная строка запчастей ремонта («одной суммой» из формы ремонта).
//
// До 27.09 её имя писалось в базу по-русски («Запчасти») на любой локали, и
// бригадир из Румынии видел в карточке ремонта чужое слово (L7 ночного аудита).
// Теперь имя пишется на языке того, кто сохранил ремонт, а старые строки
// переводятся при показе — по точному совпадению с прежней константой.
import { t, type Locale } from "@/lib/i18n/messages";

export const LEGACY_AGGREGATE_PARTS_NAME = "Запчасти";

export function partDisplayName(name: string, locale: Locale): string {
  return name === LEGACY_AGGREGATE_PARTS_NAME ? t(locale, "repairParts") : name;
}
