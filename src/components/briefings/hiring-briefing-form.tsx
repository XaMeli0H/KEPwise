"use client";

// Инструктаж при приёме: один экран на все недостающие темы (§ 3.3 спека
// библиотеки).
//
// Почему одним экраном, а не мастером с шагами: в проекте уже решено, что
// «мастер» — это одна прокручиваемая страница без кнопок «дальше» (образец —
// замена автомобиля). Дата и кто проводит заполняются один раз на все четыре
// темы: спрашивать это четырежды значило бы заставить вводить одно и то же.
//
// Материал у каждой темы подставляется САМ — из библиотеки, на языке
// сотрудника, а годовая тема ещё и вариантом по его должности. Это главное
// изменение фазы 2: до неё приёмный поток материала не принимал вовсе, и
// кадровик подписывал человека под темой, бланка которой у него в руках не
// было. Язык переключается («Другой язык»), бланк можно скачать и распечатать
// до разговора.
//
// Продолжительности в форме нет (решение владельца, 19.09): остаётся дата —
// «когда провели». Подставить число за человека нельзя, оно печатается в
// Nachweis, который читает проверяющий.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { createHiringBriefings, type HiringTopicInput } from "@/lib/actions/briefings";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
// Дата редакции — день без времени, поэтому печатается в UTC: иначе ночью по
// Берлину бланк «от 20.09» показался бы датированным вчерашним днём.
import { formatDate } from "@/lib/i18n/datetime";
import {
  TEMPLATE_LOCALES,
  pickTemplate,
  type TemplateBrowserRow,
  type TemplateLocale,
} from "@/lib/briefings/template-library";
import { InstructorField } from "./instructor-field";
import { TemplateDownload } from "./template-download";
import type { BriefingCategory, BriefingTemplateVariant } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

/** Тема, которой у человека ещё нет — с готовым текстом от сервера. */
export interface HiringTopicOption {
  category: BriefingCategory;
  no: number;
  title: string;
  /** Содержание: текст последней закрытой ведомости фирмы, иначе черновик по нормам. */
  content: string;
  law: string;
  recurrence: string;
}

/** Вариант годовой темы в переводе страницы — для выбора, когда должность его не задаёт. */
export interface HiringVariantOption {
  variant: BriefingTemplateVariant;
  title: string;
}

export interface HiringFormLabels {
  topics: string;
  date: string;
  instructor: string;
  /** Подсказка, когда среди сотрудников нет совпадений. */
  nothingFound: string;
  submit: string;
  topicsRequired: string;
  /** Все четыре уже подписаны — заводить нечего. */
  allDone: string;
  /** «редакция» — слово перед датой. */
  stand: string;
  /** «Другой язык» */
  otherLanguage: string;
  /** «Скачать для печати» */
  print: string;
  /** Для темы нет ни одной редакции — она пройдёт без материала. */
  noTemplate: string;
  /** Редакции на выбранном языке нет, предлагается немецкая. */
  noEdition: string;
  /** «Это образец — дополните под своё предприятие». */
  sampleNote: string;
  variantLabel: string;
}

export function HiringBriefingForm({
  employeeId,
  options,
  today,
  defaultInstructor,
  instructorNames = [],
  templates,
  templateLocale,
  defaultVariant,
  variantOptions,
  labels,
  cardOpen = true,
}: {
  employeeId: string;
  options: HiringTopicOption[];
  today: string;
  defaultInstructor: string;
  /** ФИО сотрудников — подсказки, а не ограничение: инструктаж ведёт и внешний. */
  instructorNames?: string[];
  /** Реестр редакций без путей в бакете. */
  templates: TemplateBrowserRow[];
  /** Язык бланков по умолчанию — язык САМОГО сотрудника, не кадровика. */
  templateLocale: TemplateLocale;
  /** Вариант годовой темы по должности; пусто — должность его не задаёт, выбирает человек. */
  defaultVariant: BriefingTemplateVariant;
  variantOptions: HiringVariantOption[];
  labels: HiringFormLabels;
  /** Открывается ли карточка этому человеку (`canOpenEmployeeCard`); нет — после записи назад в «Инструктажи». */
  cardOpen?: boolean;
}) {
  const { tError, locale } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // По умолчанию отмечены все недостающие темы: приём закрывают целиком, а
  // снять лишнюю дешевле, чем вспомнить про забытую.
  const [picked, setPicked] = useState<BriefingCategory[]>(options.map((o) => o.category));
  const [date, setDate] = useState(today);
  const [instructor, setInstructor] = useState(defaultInstructor);
  // Язык бланка — у каждой темы свой: человек мог принести немецкий оригинал
  // одной темы и попросить русский по другой.
  const [langs, setLangs] = useState<Partial<Record<BriefingCategory, TemplateLocale>>>({});
  const [openLang, setOpenLang] = useState<BriefingCategory | null>(null);
  const [variant, setVariant] = useState<BriefingTemplateVariant>(defaultVariant);

  const field = "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm";
  const chip = (active: boolean) =>
    `min-h-9 rounded-full border px-3 text-xs ${
      active ? "border-transparent bg-accent text-accent-foreground font-medium" : "border-border text-muted-foreground"
    }`;

  /**
   * Редакция для темы: вариант есть только у годовой (у разовых он пустой по
   * построению — бланк один), язык — свой у каждой темы.
   */
  /** Вариант есть только у годовой темы: у разовых бланк один и вариант пустой. */
  const variantFor = (category: BriefingCategory): BriefingTemplateVariant =>
    category === "gesamtunterweisung" ? variant : "";

  const pickFor = useMemo(
    () => (category: BriefingCategory) =>
      pickTemplate(templates, {
        category,
        variant: category === "gesamtunterweisung" ? variant : "",
        locale: langs[category] ?? templateLocale,
      }),
    [templates, variant, langs, templateLocale],
  );

  function toggle(category: BriefingCategory) {
    setPicked((prev) =>
      prev.includes(category) ? prev.filter((c) => c !== category) : [...prev, category],
    );
  }

  function submit() {
    setError(null);
    if (picked.length === 0) {
      setError(labels.topicsRequired);
      return;
    }
    const topics: HiringTopicInput[] = options
      .filter((o) => picked.includes(o.category))
      .map((o) => ({
        category: o.category,
        title: o.title,
        content_summary: o.content,
        // Копию делает сервер: здесь уезжает только id редакции и вариант,
        // который видел человек, — по ним сервер сверяет, что бланк той же темы.
        material_template_id: pickFor(o.category)?.id ?? null,
        material_variant: variantFor(o.category),
      }));

    startTransition(async () => {
      try {
        const result = await createHiringBriefings({
          employeeId,
          topics,
          briefing_date: date,
          instructor_name: instructor.trim(),
        });
        // Ведём к первой ведомости, которую предстоит подписать: созданной или
        // уже начатой. Если подписывать нечего (всё подписано другим человеком
        // параллельно) — возвращаем в карточку, а не в пустой обход.
        const first = result.created[0] ?? result.resumed[0] ?? null;
        // replace: форма приёма (?add=briefing) не остаётся в истории — «назад»
        // из обхода ведёт в карточку сотрудника. Подписывать нечего — шаг назад в
        // карточку под формой: replace клал её в историю второй раз (17.10).
        if (first) router.replace(`/compliance-management/briefings/${first.briefingId}/round`);
        else leave.back(cardOpen ? `/employees/${employeeId}` : "/compliance-management/briefings", { refresh: true });
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  if (options.length === 0) {
    return <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{labels.allDone}</p>;
  }

  const needsVariant = defaultVariant === "" && options.some((o) => o.category === "gesamtunterweisung");

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{labels.topics}</p>

        {/* Должность не говорит, какой годовой бланк нужен («другое», пусто) —
            спрашиваем прямо. Угадать нельзя: водительский и офисный инструктажи
            стоят на разных нормах. */}
        {needsVariant && (
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">{labels.variantLabel}</span>
            <div className="flex flex-wrap gap-2">
              {variantOptions
                .filter((v) => v.variant !== "")
                .map((v) => (
                  <button
                    key={v.variant}
                    type="button"
                    aria-pressed={variant === v.variant}
                    onClick={() => setVariant(v.variant)}
                    className={chip(variant === v.variant)}
                  >
                    {v.title}
                  </button>
                ))}
            </div>
          </div>
        )}

        <ul className="space-y-1">
          {options.map((o) => {
            const on = picked.includes(o.category);
            const lang = langs[o.category] ?? templateLocale;
            const template = pickFor(o.category);
            return (
              <li key={o.category} className="border-t border-border/60 pt-1 first:border-t-0 first:pt-0">
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(o.category)}
                  className="flex w-full items-start gap-2 rounded-xl px-2 py-2 text-left hover:bg-background"
                >
                  <span
                    className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs ${
                      on ? "border-accent bg-accent text-accent-foreground" : "border-border text-transparent"
                    }`}
                  >
                    ✓
                  </span>
                  <span className="min-w-0">
                    <span className="text-sm">
                      <span className="tabular-nums text-muted-foreground">{o.no} </span>
                      {o.title}
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      {o.law} · {o.recurrence}
                    </span>
                  </span>
                </button>

                {/* Материал у отмеченной темы: что подставилось, на каком языке,
                    и два действия рядом — сменить язык и распечатать. */}
                {on && (
                  <div className="space-y-1 px-2 pb-2 pl-9">
                    {template ? (
                      <>
                        <p className="text-[11px] tabular-nums text-muted-foreground">
                          <span className="uppercase">{template.locale}</span> · {labels.stand}{" "}
                          {formatDate(template.edition_date, "UTC", locale)} · {template.version_label}
                          {template.locale !== lang ? ` · ${labels.noEdition}` : ""}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setOpenLang(openLang === o.category ? null : o.category)}
                            className="text-xs text-muted-foreground underline"
                          >
                            {labels.otherLanguage}
                          </button>
                          <TemplateDownload templateId={template.id} label={labels.print} />
                        </div>
                        {openLang === o.category && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {TEMPLATE_LOCALES.map((l) => (
                              <button
                                key={l}
                                type="button"
                                aria-pressed={lang === l}
                                onClick={() => {
                                  setLangs((prev) => ({ ...prev, [o.category]: l }));
                                  setOpenLang(null);
                                }}
                                className={`${chip(lang === l)} uppercase`}
                              >
                                {l}
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      // Материала нет — говорим это вслух: тема всё равно
                      // проводится, но бланк кадровик приносит свой.
                      <p className="text-[11px] text-muted-foreground">{labels.noTemplate}</p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <p className="text-xs text-muted-foreground">{labels.sampleNote}</p>
      </section>

      <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <label className="block space-y-1">
          <span className="text-sm font-medium">{labels.date}</span>
          <DateField
            value={date}
            // Дата беседы — не позже сегодня (DT7): сервер откажет будущей.
            max={today}
            onChange={(e) => setDate(e.target.value)}
            className={`${field} tabular-nums`}
          />
        </label>

        <div className="space-y-1">
          <span className="text-sm font-medium">{labels.instructor}</span>
          <InstructorField
            value={instructor}
            onChange={setInstructor}
            names={instructorNames}
            nothingFound={labels.nothingFound}
          />
        </div>
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}

      <button
        type="button"
        onClick={submit}
        disabled={pending}
        className="min-h-11 w-full rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {labels.submit}
      </button>
    </div>
  );
}
