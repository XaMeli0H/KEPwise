// Четыре обязательных инструктажа годового цикла — справочник в коде, как
// NACHWEIS_RULES у Marktzugang. Это не «предложения», а то, что фирма проводит
// каждый год; свой инструктаж с произвольной темой остаётся отдельным путём.
//
// Содержание здесь — ЧЕРНОВИК по нормам: его правят под материалы своей фирмы
// перед первым проведением. Программа не отвечает за полноту материала,
// отвечает работодатель (§ 12 ArbSchG), поэтому текст сознательно перечисляет
// темы, а не пересказывает инструктаж.
//
// Цикл у всех четырёх — год. Несовершеннолетним полгода считает уже
// `cycleMonths` из rules.ts (§ 29 Abs. 2 JArbSchG), отдельного правила тут нет.
import type { BriefingCategory } from "@/types/database";

export interface BriefingPreset {
  /** Номер в годовом цикле — им же упорядочен список на экране. */
  no: number;
  category: BriefingCategory;
  /** Ключ названия темы в словаре (i18n). */
  titleKey: string;
  /** Ключ чернового содержания: перечень того, что входит в инструктаж. */
  contentKey: string;
  /** Нормы, на которые опирается тема — печатаются подсказкой под выбором. */
  law: string;
}

export const BRIEFING_PRESETS: BriefingPreset[] = [
  {
    no: 1,
    category: "gesamtunterweisung",
    titleKey: "briefingCatGesamtunterweisung",
    contentKey: "briefingPresetGesamtContent",
    law: "§ 12 ArbSchG · § 4 DGUV Vorschrift 1 · BetrSichV · § 10 ArbSchG",
  },
  {
    no: 2,
    category: "datenschutz",
    titleKey: "briefingCatDatenschutz",
    contentKey: "briefingPresetDatenschutzContent",
    law: "Art. 32 DSGVO · § 53 BDSG",
  },
  {
    no: 3,
    category: "gleichbehandlung",
    titleKey: "briefingCatGleichbehandlung",
    contentKey: "briefingPresetGleichbehandlungContent",
    law: "§ 12 Abs. 2 AGG",
  },
  {
    no: 4,
    category: "ausweispflicht",
    titleKey: "briefingCatAusweispflicht",
    contentKey: "briefingPresetAusweisContent",
    law: "§ 2a Abs. 1 SchwarzArbG",
  },
];

/** Темы, которые фирма обязана проводить каждый год. */
export const MANDATORY_CATEGORIES: BriefingCategory[] = BRIEFING_PRESETS.map((p) => p.category);

export function presetFor(category: BriefingCategory): BriefingPreset | undefined {
  return BRIEFING_PRESETS.find((p) => p.category === category);
}

export function isMandatory(category: BriefingCategory): boolean {
  return MANDATORY_CATEGORIES.includes(category);
}
