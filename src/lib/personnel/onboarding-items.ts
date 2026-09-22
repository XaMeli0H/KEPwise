// src/lib/personnel/onboarding-items.ts — подписи пунктов приёма.
//
// У пунктов две природы. Пункты шаблона переведены на все шесть языков и
// подпись берут из словаря по ключу. Пункты, заведённые компанией, хранят свой
// текст — переводить его нам нечем, и подменять на ключ нельзя: человек не
// найдёт в списке строку, которую сам же написал.
import type { JobRole } from "@/types/database";
import type { OnboardingItemDef } from "./onboarding-config";

/**
 * Ключ пункта шаблона → ключ словаря.
 *
 * Шаблон 172 — лист компании ровно в том виде, в каком его ведут на проде:
 * восемь административных пунктов (договоры, анкета, инструктажи, жильё,
 * родительство) и одиннадцать операционных (пропуск, сканер, тур, документы,
 * обучение, субаренда, авто, карта, оснащение, одежда, учёт времени).
 *
 * Ключи прежних пунктов сохранены (в том числе `training` и `contract`), чтобы
 * отметки у заведённых людей не пропали: в `employees.onboarding` галочка лежит
 * по ключу. Меняются подпись и колонка, ключ — никогда.
 */
export const DEFAULT_ITEM_LABEL_KEY: Record<string, string> = {
  // Административные (field): договоры и кадровые бумаги.
  internship_contract: "obInternshipContract",
  internship_contract_change: "obInternshipContractChange",
  contract: "obContract",
  contract_change: "obContractChange",
  personnel_questionnaire: "obPersonnelQuestionnaire",
  briefings: "obBriefings",
  accommodation_docs: "obAccommodationDocs",
  parenthood_proof: "obParenthoodProof",
  // Операционные (office): пропуск, снаряжение, машина, карта, время.
  id: "obId",
  scanner: "obScanner",
  tour: "obTour",
  docs: "obDocs",
  training: "obTrainingInstructions",
  sublease: "obSublease",
  vehicle: "obVehicle",
  card: "obCard",
  equipment_instructions: "obEquipmentInstructions",
  clothing: "obClothing",
  timesheet: "obTimesheet",
};

/** Пункт с его подписью и местом, как он лежит в базе. */
export interface OnboardingItemRow extends OnboardingItemDef {
  id: string;
  /** Текст компании; пусто у пунктов шаблона — подпись берётся из словаря. */
  title: string;
  sortOrder: number;
  isDefault: boolean;
  /** Колонка чек-листа: `field` — «Административные» (договоры и кадровые бумаги), `office` — «Операционные» (Ausweis, сканер, тур, машина, карта). Разложены так с 172. */
  group: OnboardingGroup;
}

export type OnboardingGroup = "field" | "office";

/**
 * Кому положена каждая колонка (171). Пустой список — всем.
 *
 * С 21.09 по 22.09 ограничение жило на ОТДЕЛЬНОМ пункте; владелец перенёс его на
 * колонку: на приёме думают списками, а не пунктами («бухгалтеру операционный
 * лист не нужен вовсе»).
 */
export type OnboardingGroupRoles = Record<OnboardingGroup, JobRole[]>;

/** Ни одна колонка не ограничена — состояние новой компании. */
export const NO_GROUP_ROLES: OnboardingGroupRoles = { field: [], office: [] };
export const ONBOARDING_GROUPS: OnboardingGroup[] = ["field", "office"];
export const ONBOARDING_GROUP_KEY: Record<OnboardingGroup, string> = {
  field: "obGroupField",
  office: "obGroupOffice",
};

export function otherGroup(group: OnboardingGroup): OnboardingGroup {
  return group === "field" ? "office" : "field";
}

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
