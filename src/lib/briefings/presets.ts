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
// годовой цикл — у общего инструктажа (Gesamtunterweisung) и у темы 8
// (ежегодный инструктаж водителя доставки), остальные три проводятся один раз
// при приёме на работу. Первые четыре обязательны КАЖДОМУ, тема 8 — только
// водителям (ответ владельца 28.09, п. 4); кому что положено, отвечает ОДНА
// функция — `mandatoryFor(role)`.
import type { BriefingCategory, JobRole } from "@/types/database";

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
  /**
   * Кому тема положена: `everyone` — каждому работающему, список должностей —
   * только им. Не «кто может присутствовать», а «с кого программа спрашивает»:
   * по нему строятся карта покрытия, долги, напоминания и карточка человека.
   */
  audience: "everyone" | JobRole[];
  /**
   * Входит ли тема в приём на работу (приёмная форма в карточке человека).
   * Тема 8 — нет: первый раз её проводят в течение первого года (ответ
   * владельца 28.09, п. 3), а не до первого выезда.
   */
  inHiring: boolean;
}

export const BRIEFING_PRESETS: BriefingPreset[] = [
  {
    no: 1,
    category: "gesamtunterweisung",
    titleKey: "briefingCatGesamtunterweisung",
    contentKey: "briefingPresetGesamtContent",
    law: "§ 12 ArbSchG · § 4 DGUV Vorschrift 1 · BetrSichV · § 10 ArbSchG",
    recurrence: "annual",
    audience: "everyone",
    inHiring: true,
  },
  {
    no: 2,
    category: "datenschutz",
    titleKey: "briefingCatDatenschutz",
    contentKey: "briefingPresetDatenschutzContent",
    law: "Art. 32 DSGVO · § 53 BDSG",
    recurrence: "on_hire",
    audience: "everyone",
    inHiring: true,
  },
  {
    no: 3,
    category: "gleichbehandlung",
    titleKey: "briefingCatGleichbehandlung",
    contentKey: "briefingPresetGleichbehandlungContent",
    law: "§ 12 Abs. 2 AGG",
    recurrence: "on_hire",
    audience: "everyone",
    inHiring: true,
  },
  {
    no: 4,
    category: "ausweispflicht",
    titleKey: "briefingCatAusweispflicht",
    contentKey: "briefingPresetAusweisContent",
    law: "§ 2a Abs. 1 SchwarzArbG",
    recurrence: "on_hire",
    audience: "everyone",
    inHiring: true,
  },
  {
    // Тема 8 из заказа владельца: «Jährliche Unterweisung für Paketzusteller und
    // Kurierfahrer». Основание — как в самом материале (слайд «Rechtsrahmen»).
    no: 5,
    category: "fahrer_jahresunterweisung",
    titleKey: "briefingCatFahrerJahres",
    contentKey: "briefingPresetFahrerJahrContent",
    law: "§ 12 ArbSchG · § 4 DGUV Vorschrift 1 · §§ 35, 36 DGUV Vorschrift 70 · §§ 22, 23 StVO · LasthandhabV",
    recurrence: "annual",
    audience: ["driver"],
    inHiring: false,
  },
];

/**
 * Все обязательные темы фирмы — колонки карты покрытия. Кому какая положена,
 * решает `mandatoryFor`, а не этот список: тема 8 в нём есть, но с офиса её не
 * спрашивают.
 */
export const MANDATORY_CATEGORIES: BriefingCategory[] = BRIEFING_PRESETS.map((p) => p.category);

/** Темы приёма на работу — то, что заводит приёмная форма в карточке человека. */
export const HIRING_CATEGORIES: BriefingCategory[] = BRIEFING_PRESETS.filter((p) => p.inHiring).map(
  (p) => p.category,
);

/** Положена ли тема человеку с этой должностью. */
export function isOwedBy(preset: BriefingPreset, role: JobRole): boolean {
  return preset.audience === "everyone" || preset.audience.includes(role);
}

/**
 * Единственный ответ на вопрос «что положено этому человеку»: обязательные темы
 * его должности в порядке справочника. Его зовут карта покрытия, долги,
 * напоминания, карточка сотрудника и приём — пять мест, которые иначе
 * разъехались бы при первой же теме «не для всех».
 */
export function mandatoryFor(role: JobRole): BriefingCategory[] {
  return BRIEFING_PRESETS.filter((p) => isOwedBy(p, role)).map((p) => p.category);
}

export function presetFor(category: BriefingCategory): BriefingPreset | undefined {
  return BRIEFING_PRESETS.find((p) => p.category === category);
}

export function isMandatory(category: BriefingCategory): boolean {
  return MANDATORY_CATEGORIES.includes(category);
}

/** Тема приёма на работу (приёмная форма) — четыре общие, без темы 8. */
export function isHiringTopic(category: BriefingCategory): boolean {
  return HIRING_CATEGORIES.includes(category);
}

/**
 * Повторяется ли тема из года в год. Своя тема, заведённая фирмой вручную, —
 * повторяется: раз её проводят, программа считает её частью цикла. Разовые —
 * только те три, которые владелец назвал разовыми.
 */
export function repeatsAnnually(category: BriefingCategory): boolean {
  return presetFor(category)?.recurrence !== "on_hire";
}
