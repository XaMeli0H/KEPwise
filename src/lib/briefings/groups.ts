// src/lib/briefings/groups.ts — две группы экрана «Инструктажи» (спек 28.09,
// § 3.4): Einarbeitung (разово при приёме) и Jährliche Unterweisung
// (ежегодно). Справочник в коде, как NACHWEIS_RULES у Marktzugang: отдельной
// таблицы групп в базе нет и не нужно (§ 12 спека).
//
// Элемент — пара (категория, вариант), ссылающаяся на `LIBRARY_TOPICS`.
// Порядок массива = порядок карточек на экране. Gesamtunterweisung стоит в
// обеих группах: это одна категория, и одна подпись засчитывается и как приём,
// и как годовой повтор.
//
// Добавить тему в будущем = файл в библиотеку + строка в `LIBRARY_TOPICS` +
// пресет + элемент группы (+ значение CHECK в миграции, если категория новая).
import { LIBRARY_TOPICS, topicFor, type LibraryTopic } from "./template-library";
import { BRIEFING_CATEGORY_KEY } from "./labels";
import { JOB_ROLES, type BriefingCategory, type BriefingTemplateVariant } from "@/types/database";

export type BriefingGroupKey = "einarbeitung" | "jaehrlich";

export const BRIEFING_GROUP_KEYS: BriefingGroupKey[] = ["einarbeitung", "jaehrlich"];

export interface GroupTopicRef {
  category: BriefingCategory;
  /**
   * Бланк темы. `''` у темы с бланками по должности (Gesamtunterweisung) —
   * ОДНА карточка, бланк (Fahrer / Büro / Werkstatt) выбирается внутри неё
   * по должности (решение владельца 28.09).
   */
  variant: BriefingTemplateVariant;
}

/**
 * Состав групп — решение владельца 28.09 (окончательное):
 *   • Einarbeitung (разово при приёме) — ровно 4 карточки: Gesamtunterweisung
 *     (одна карточка, бланк по должности), защита данных, AGG, документы.
 *   • Jährliche Unterweisung — ровно 2: Gesamtunterweisung для ВСЕХ (бланк по
 *     должности) и тема 8 — только водителям.
 * Больше ничего; блока «Другие должности» нет.
 */
export const BRIEFING_GROUPS: Record<BriefingGroupKey, GroupTopicRef[]> = {
  einarbeitung: [
    { category: "gesamtunterweisung", variant: "" },
    { category: "datenschutz", variant: "" },
    { category: "gleichbehandlung", variant: "" },
    { category: "ausweispflicht", variant: "" },
  ],
  jaehrlich: [
    { category: "gesamtunterweisung", variant: "" },
    { category: "fahrer_jahresunterweisung", variant: "driver" },
  ],
};

/** Ключ названия группы в словаре. */
export const BRIEFING_GROUP_TITLE_KEY: Record<BriefingGroupKey, string> = {
  einarbeitung: "briefingGroupEinarbeitung",
  jaehrlich: "briefingGroupJaehrlich",
};

/** Карточка группы: тема (заголовок — название категории) и её бланки. */
export type GroupTopic = LibraryTopic & {
  /** Бланки темы в библиотеке: у Gesamtunterweisung — три, по должностям; у прочих — один. */
  variants: LibraryTopic[];
};

/** Бланки темы (строки библиотеки этой категории) в порядке библиотеки. */
export function topicVariants(category: BriefingCategory): LibraryTopic[] {
  return LIBRARY_TOPICS.filter((x) => x.category === category);
}

/** Темы группы в порядке экрана. */
export function groupTopics(group: BriefingGroupKey): GroupTopic[] {
  return BRIEFING_GROUPS[group].map((ref) => {
    const variants = topicVariants(ref.category);
    const single = ref.variant ? topicFor(ref.category, ref.variant) : variants.length === 1 ? variants[0] : null;
    if (single) return { ...single, titleKey: BRIEFING_CATEGORY_KEY[single.category], variants: [single] };
    // Сторож groups.test.ts не даёт сюда попасть теме без бланков; исключение —
    // чтобы опечатка не превратилась в пустую карточку молча.
    if (variants.length === 0) throw new Error(`briefing group topic missing: ${ref.category}:${ref.variant}`);
    // Тема с бланками по должности: одна карточка на всех, кому положен
    // любой из бланков, плюс должность «другое» (бланк для неё не угадывается,
    // засчитывается любой) — то есть всем.
    return {
      ...variants[0],
      variant: "",
      titleKey: BRIEFING_CATEGORY_KEY[ref.category],
      lawNote: [...new Set(variants.flatMap((v) => v.lawNote.split(" · ")))].join(" · "),
      audience: [...JOB_ROLES],
      variants,
    };
  });
}

export function isBriefingGroup(value: string): value is BriefingGroupKey {
  return (BRIEFING_GROUP_KEYS as string[]).includes(value);
}
