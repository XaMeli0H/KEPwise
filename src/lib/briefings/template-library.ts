// src/lib/briefings/template-library.ts — библиотека общих материалов
// инструктажей: что за темы в ней есть, какой вариант кому положен, на каком
// языке дать бланк и как он называется человеку.
//
// ЧИСТАЯ логика: ни базы, ни Storage, ни сессии — только правила. Реестр
// редакций (таблица `briefing_templates`, миграция 166) сюда приходит списком,
// решение «какой файл показать» принимается здесь и проверяется тестами.
//
// Материалы общие для всех фирм — решение владельца 19.09. Программа доказывает
// ФАКТ проведения, за содержание отвечает работодатель (§ 12 ArbSchG, § 5
// Gefährdungsbeurteilung), поэтому на экране библиотеки рядом стоит оговорка
// «образец, дополните под своё предприятие».
import type {
  BriefingCategory,
  BriefingTemplate,
  BriefingTemplateVariant,
  JobRole,
} from "@/types/database";
import type { Locale } from "@/lib/i18n/locales";

/** Языки, на которых у нас реально есть бланки (редакция 2026.1). */
export type TemplateLocale = "de" | "ru" | "en" | "ro";
export const TEMPLATE_LOCALES: TemplateLocale[] = ["de", "ru", "en", "ro"];

/**
 * Вариант годового инструктажа по должности человека.
 *
 * Водитель учится своему (§ 35 DGUV V 70, § 22 StVO), мастерская — своему
 * (§ 14 GefStoffV, § 12 BetrSichV), остальной штат — офисному (ArbStättV
 * Anhang 6). `other` — «должность не указана»: угадывать нельзя, вариант
 * выбирает человек, поэтому возвращается пустая строка.
 */
export function variantForJobRole(role: JobRole): BriefingTemplateVariant {
  switch (role) {
    case "driver":
    // Vorarbeiter работает в зале и на рампе вместе с водителями — его годовой
    // материал тот же, что у доставки (167).
    case "foreman":
      return "driver";
    case "mechanic":
    case "warehouse":
      return "workshop";
    case "dispatcher":
    case "fleet_manager":
    case "transport_manager":
    case "accountant":
    case "hr":
    case "office":
    case "management":
      return "office";
    default:
      return "";
  }
}

/**
 * Язык бланка для человека с таким языком интерфейса.
 *
 * tr и pl → немецкий: материалов на этих языках у нас нет (спек § 8), а выдать
 * пустоту вместо бланка нельзя. Подтверждение понимания участник всё равно
 * даёт НА СВОЁМ языке — за это отвечает `confirm_locale` у подписи, и немецкий
 * бланк это не отменяет.
 */
export function templateLocaleFor(locale: Locale): TemplateLocale {
  return (TEMPLATE_LOCALES as string[]).includes(locale) ? (locale as TemplateLocale) : "de";
}

/** Немецкие названия бланков — они печатаются в Nachweis и на самом файле. */
const GERMAN_TITLE: Record<string, string> = {
  "gesamtunterweisung:driver": "Gesamtunterweisung Paketzustellung",
  "gesamtunterweisung:workshop": "Gesamtunterweisung Werkstatt",
  "gesamtunterweisung:office": "Unterweisung Bürotätigkeiten",
  "datenschutz:": "Datenschutzvereinbarung",
  "gleichbehandlung:": "Gleichbehandlungsunterweisung (AGG)",
  "ausweispflicht:": "Unterweisung Ausweispflicht",
  "fahrer_jahresunterweisung:driver": "Jährliche Unterweisung Paketzusteller und Kurierfahrer",
};

export function germanTitle(category: BriefingCategory, variant: BriefingTemplateVariant): string {
  return GERMAN_TITLE[`${category}:${variant}`] ?? GERMAN_TITLE[`${category}:`] ?? category;
}

/**
 * Тема библиотеки: карточка на экране и правило, кому она положена.
 *
 * Семь штук — ровно те материалы, которые дал владелец (шесть 20.09 и тема 8
 * 28.09). `recurrence` берётся из того же решения, что и в BRIEFING_PRESETS:
 * годовой цикл у Gesamtunterweisung и темы 8, три разовые проводятся при приёме.
 * Какая тема в какой группе экрана (Einarbeitung / Jährliche) — `groups.ts`.
 */
export interface LibraryTopic {
  category: BriefingCategory;
  variant: BriefingTemplateVariant;
  /** Ключ названия темы в словаре. */
  titleKey: string;
  /** Основание одной строкой, по-немецки: закон не переводим (глоссарий). */
  lawNote: string;
  recurrence: "annual" | "on_hire";
  /** Кому эта тема положена. Пустой список не бывает: тема без адресата бессмысленна. */
  audience: JobRole[];
}

const EVERYONE: JobRole[] = [
  "driver", "foreman", "supervisor", "dispatcher", "fleet_manager", "transport_manager", "mechanic", "warehouse",
  "accountant", "hr", "office", "management", "other",
];

export const LIBRARY_TOPICS: LibraryTopic[] = [
  {
    category: "gesamtunterweisung",
    variant: "driver",
    titleKey: "briefingLibGesamtDriver",
    lawNote: "§ 12 ArbSchG · § 4 DGUV Vorschrift 1 · § 35 DGUV V 70 · § 22 StVO · ASR A2.2 · § 10 ArbSchG",
    recurrence: "annual",
    audience: ["driver", "foreman"],
  },
  {
    // Тема 8 (28.09): ежегодный инструктаж водителя доставки. Только водителям
    // (ответ владельца 28.09, п. 4) — у Vorarbeiter свой годовой Gesamt.
    category: "fahrer_jahresunterweisung",
    variant: "driver",
    titleKey: "briefingLibFahrerJahr",
    lawNote: "§ 12 ArbSchG · § 4 DGUV Vorschrift 1 · §§ 35, 36 DGUV Vorschrift 70 · §§ 22, 23 StVO · LasthandhabV",
    recurrence: "annual",
    audience: ["driver"],
  },
  {
    category: "gesamtunterweisung",
    variant: "workshop",
    titleKey: "briefingLibGesamtWorkshop",
    lawNote: "§ 12 ArbSchG · § 4 DGUV Vorschrift 1 · § 14 GefStoffV · § 12 BetrSichV",
    recurrence: "annual",
    audience: ["mechanic", "warehouse"],
  },
  {
    category: "gesamtunterweisung",
    variant: "office",
    titleKey: "briefingLibGesamtOffice",
    lawNote: "§ 12 ArbSchG · ArbStättV Anhang 6 · § 4 DGUV Vorschrift 1",
    recurrence: "annual",
    audience: ["dispatcher", "fleet_manager", "transport_manager", "accountant", "hr", "office", "management"],
  },
  {
    category: "datenschutz",
    variant: "",
    titleKey: "briefingCatDatenschutz",
    lawNote: "§ 26 BDSG · Art. 32 Abs. 4 DSGVO · Verpflichtung auf Vertraulichkeit",
    recurrence: "on_hire",
    audience: EVERYONE,
  },
  {
    category: "gleichbehandlung",
    variant: "",
    titleKey: "briefingCatGleichbehandlung",
    lawNote: "§ 12 Abs. 2 AGG · § 12 Abs. 5 AGG (Beschwerdestelle)",
    recurrence: "on_hire",
    audience: EVERYONE,
  },
  {
    category: "ausweispflicht",
    variant: "",
    titleKey: "briefingCatAusweispflicht",
    lawNote: "§ 2a Abs. 2 SchwarzArbG",
    recurrence: "on_hire",
    audience: EVERYONE,
  },
];

export function topicFor(
  category: BriefingCategory,
  variant: BriefingTemplateVariant,
): LibraryTopic | undefined {
  return LIBRARY_TOPICS.find((x) => x.category === category && x.variant === variant);
}

export interface TemplatePick {
  category: BriefingCategory;
  variant: BriefingTemplateVariant;
  locale: Locale;
}

/**
 * Редакция в том виде, в каком её отдаёт `briefing_templates_list()`: без
 * `created_by` — это id платформенного админа, а не факт о материале.
 */
export type TemplateRegistryRow = Omit<BriefingTemplate, "created_by">;

/**
 * То же для браузера — без пути в бакете.
 *
 * Путь в приватном бакете без подписанной ссылки бесполезен, но в payload
 * страницы ему всё равно делать нечего: экран показывает дату редакции и
 * версию, а файл открывает сервер после проверки права.
 */
export type TemplateBrowserRow = Omit<TemplateRegistryRow, "storage_path">;

/**
 * Редакция для браузера: перечисляем поля поимённо, а не вычитаем путь из
 * объекта. Новая колонка реестра тогда не уедет в payload сама собой — её
 * придётся добавить сюда руками, то есть подумав.
 */
export function toBrowserRow(template: TemplateRegistryRow): TemplateBrowserRow {
  return {
    id: template.id,
    category: template.category,
    variant: template.variant,
    locale: template.locale,
    edition_date: template.edition_date,
    version_label: template.version_label,
    file_name: template.file_name,
    law_note: template.law_note,
    created_at: template.created_at,
  };
}

/**
 * Минимум, по которому выбирается редакция. Обобщение, а не `BriefingTemplate`:
 * тем же правилом пользуются и браузер (у него строки без пути), и сервер (у
 * него полные) — раздвоить выбор значило бы получить два разных ответа на один
 * вопрос «какой файл дать человеку».
 */
export interface TemplatePickable {
  category: BriefingCategory;
  variant: BriefingTemplateVariant;
  locale: Locale;
  edition_date: string;
  created_at: string;
}

/** Свежая редакция сверху; при равной дате — та, что создана позже. */
function newestFirst(a: TemplatePickable, b: TemplatePickable): number {
  if (a.edition_date !== b.edition_date) return a.edition_date < b.edition_date ? 1 : -1;
  return a.created_at < b.created_at ? 1 : -1;
}

/**
 * Какой файл дать человеку.
 *
 * Цепочка отступления ровно одна и короткая: точное совпадение → та же тема и
 * вариант по-немецки → ничего. Язык отступает, тема и вариант — никогда:
 * водителю нельзя подсунуть офисный бланк, а офисному — водительский, это
 * разные инструктажи по разным нормам. Пусто — экран честно говорит «материала
 * нет», а не показывает чужой.
 */
export function pickTemplate<T extends TemplatePickable>(
  list: T[],
  { category, variant, locale }: TemplatePick,
): T | null {
  const sameTopic = list
    .filter((x) => x.category === category && x.variant === variant)
    .sort(newestFirst);
  return (
    sameTopic.find((x) => x.locale === locale) ??
    sameTopic.find((x) => x.locale === "de") ??
    null
  );
}

/**
 * Говорящее имя материала: «Gesamtunterweisung Paketzustellung — Vorlage
 * KEPwise (RU), Stand 2026.1». Оно попадает в `material_name` ведомости и
 * печатается в Nachweis, поэтому название темы остаётся немецким (глоссарий:
 * Gesamtunterweisung, Nachweis не переводим), а язык бланка и слово «редакция»
 * — на языке того, кто смотрит.
 */
/**
 * Имя материала в ДОКУМЕНТАХ фирмы (`material_name` ведомости) — всегда
 * по-немецки, независимо от того, кто заводил инструктаж.
 *
 * Отдельно от `templateDisplayName` намеренно: то имя видит человек на экране,
 * и там «образец KEPwise, редакция 2026.1» по-русски уместно. А `material_name`
 * печатается в Nachweis — документе для немецкого проверяющего, где рядом
 * стоит «Vorlage KEPwise, Stand …». Русская фраза внутри немецкого
 * доказательства выглядела бы чужой строкой, да ещё и с версией дважды
 * (ревью 20.09). В скобках — язык САМОГО бланка: по нему видно, на каком языке
 * человек читал материал.
 */
export function templateFileLabel(
  template: Pick<BriefingTemplate, "category" | "variant" | "locale" | "version_label">,
): string {
  const title = germanTitle(template.category, template.variant);
  return `${title} — Vorlage KEPwise (${template.locale.toUpperCase()}), Stand ${template.version_label}`;
}

export function templateDisplayName(
  template: Pick<BriefingTemplate, "category" | "variant" | "locale" | "version_label">,
  // Перевод, а не язык: модуль берут и клиентские формы, а словарь шести языков
  // в браузер не везём (client-bundle.test.ts). Сервер передаёт `(k) => t(locale, k)`,
  // клиент — `t` из useI18n().
  tr: (key: string) => string,
): string {
  const title = germanTitle(template.category, template.variant);
  const tag = template.locale.toUpperCase();
  return `${title} — ${tr("briefingLibVorlage")} (${tag}), ${tr("briefingLibStand")} ${template.version_label}`;
}
