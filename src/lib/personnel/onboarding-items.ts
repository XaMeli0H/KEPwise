// src/lib/personnel/onboarding-items.ts — подписи пунктов приёма.
//
// У пунктов две природы. Наши восемь переведены на все шесть языков и подпись
// берут из словаря по ключу. Пункты, заведённые компанией, хранят свой текст —
// переводить его нам нечем, и подменять на ключ нельзя: человек не найдёт в
// списке строку, которую сам же написал.
import type { OnboardingItemDef } from "./onboarding-config";

/** Ключ пункта из набора по умолчанию → ключ словаря. */
export const DEFAULT_ITEM_LABEL_KEY: Record<string, string> = {
  contract: "obContract",
  id: "obId",
  clothing: "obClothing",
  scanner: "obScanner",
  training: "obTraining",
  vehicle: "obVehicle",
  card: "obCard",
  tour: "obTour",
};

/** Пункт с его настройками и подписью, как он лежит в базе. */
export interface OnboardingItemRow extends OnboardingItemDef {
  id: string;
  /** Текст компании; пусто у наших — подпись берётся из словаря. */
  title: string;
  sortOrder: number;
  dueDays: number | null;
  isDefault: boolean;
  /** Колонка чек-листа: `field` — оперативная, `office` — операционная (12.09). */
  group: OnboardingGroup;
}

export type OnboardingGroup = "field" | "office";
export const ONBOARDING_GROUPS: OnboardingGroup[] = ["field", "office"];
export const ONBOARDING_GROUP_KEY: Record<OnboardingGroup, string> = {
  field: "obGroupField",
  office: "obGroupOffice",
};

/**
 * Подпись пункта. `translate` — это `t` активной локали.
 *
 * Пункт компании без текста и без известного ключа отдаёт сам ключ: пустая
 * строка в списке хуже — по ней не понять, какую галочку ставят.
 */
export function onboardingItemLabel(
  item: { key: string; title?: string },
  translate: (key: string) => string,
): string {
  if (item.title) return item.title;
  const dictKey = DEFAULT_ITEM_LABEL_KEY[item.key];
  return dictKey ? translate(dictKey) : item.key;
}
