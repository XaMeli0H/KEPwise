// Четыре обязательных инструктажа годового цикла — справочник в коде, как
// NACHWEIS_RULES у Marktzugang. Это не «предложения», а то, что фирма проводит
// каждый год; свой инструктаж с произвольной темой остаётся отдельным путём.
//
// Содержание здесь — ЧЕРНОВИК по нормам: его правят под материалы своей фирмы
// перед первым проведением. Программа не отвечает за полноту материала,
// отвечает работодатель (§ 12 ArbSchG), поэтому текст сознательно перечисляет
// темы, а не пересказывает инструктаж.
//
// Повторяются они по-разному, и это решение владельца, а не догадка кода:
// годовой цикл — только у первой темы, остальные три проводятся один раз при
// приёме на работу. Все четыре при этом обязательны КАЖДОМУ новичку, поэтому
// человек без подписи считается пропуском по любой из них.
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
  /**
   * Как часто повторяется. `annual` — при приёме и дальше каждый год
   * (несовершеннолетним полгода считает `cycleMonths`, § 29 Abs. 2 JArbSchG).
   * `on_hire` — один раз при приёме: подписал, и вопрос закрыт; повтора
   * программа не требует, но провести тему заново можно в любой день.
   */
  recurrence: "annual" | "on_hire";
}

export const BRIEFING_PRESETS: BriefingPreset[] = [
  {
    no: 1,
    category: "gesamtunterweisung",
    titleKey: "briefingCatGesamtunterweisung",
    contentKey: "briefingPresetGesamtContent",
    law: "§ 12 ArbSchG · § 4 DGUV Vorschrift 1 · BetrSichV · § 10 ArbSchG",
    recurrence: "annual",
  },
  {
    no: 2,
    category: "datenschutz",
    titleKey: "briefingCatDatenschutz",
    contentKey: "briefingPresetDatenschutzContent",
    law: "Art. 32 DSGVO · § 53 BDSG",
    recurrence: "on_hire",
  },
  {
    no: 3,
    category: "gleichbehandlung",
    titleKey: "briefingCatGleichbehandlung",
    contentKey: "briefingPresetGleichbehandlungContent",
    law: "§ 12 Abs. 2 AGG",
    recurrence: "on_hire",
  },
  {
    no: 4,
    category: "ausweispflicht",
    titleKey: "briefingCatAusweispflicht",
    contentKey: "briefingPresetAusweisContent",
    law: "§ 2a Abs. 1 SchwarzArbG",
    recurrence: "on_hire",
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

/**
 * Повторяется ли тема из года в год. Своя тема, заведённая фирмой вручную, —
 * повторяется: раз её проводят, программа считает её частью цикла. Разовые —
 * только те три, которые владелец назвал разовыми.
 */
export function repeatsAnnually(category: BriefingCategory): boolean {
  return presetFor(category)?.recurrence !== "on_hire";
}
