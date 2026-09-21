"use client";

// Создание инструктажа — мастер в два шага (§ 3.2 спека библиотеки):
//   1. Тема и материал → 2. Участники → 3. Проведение (существующий обход).
//
// Третий шаг живёт не здесь: он начинается после создания, на /…/round. В шапке
// он всё равно нарисован — человек должен видеть, что впереди, иначе «Создать»
// в конце второго шага выглядит как конец дела, а подписей ещё нет.
//
// Состав ведомости решает не эта форма, а `participantsFor` внутри
// `RolePicker` — здесь только поля записи и отправка.
//
// Главный путь — четыре обязательные темы годового цикла: их выбирают
// карточкой, и название с содержанием подставляются сами. Свой инструктаж
// остался отдельной карточкой рядом: он редкий, но без него фирма не проведёт
// тему, которой нет в справочнике.
//
// Продолжительности и роли инструктирующего в форме нет (решение владельца,
// 19.09): остаётся дата — «когда провели». Подставлять продолжительность за
// человека нельзя, она печатается в Nachweis как доказательство.
//
// Все подписи приходят пропсами: компонент клиентский, а словарь разбирает
// серверная страница, поэтому ключи i18n сюда не тянем.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createBriefing } from "@/lib/actions/briefings";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
// Дата редакции — день без времени, поэтому печатается в UTC: иначе ночью по
// Берлину бланк «от 20.09» показался бы датированным вчерашним днём.
import { formatDate } from "@/lib/i18n/datetime";
import { uploadBriefingMaterial, type UploadedMaterial } from "@/lib/briefings/material-upload";
import {
  TEMPLATE_LOCALES,
  pickTemplate,
  templateDisplayName,
  templateLocaleFor,
  variantForJobRole,
  type TemplateBrowserRow,
  type TemplateLocale,
} from "@/lib/briefings/template-library";
import { InstructorField } from "./instructor-field";
import { RolePicker, type RolePickerLabels, type RosterPerson } from "./role-picker";
import type { BriefingCategory, BriefingTemplateVariant, JobRole } from "@/types/database";

/** Готовая тема из справочника — уже переведённая страницей. */
export interface PresetOption {
  no: number;
  category: BriefingCategory;
  title: string;
  /** Черновик содержания: перечень того, что входит в тему. */
  content: string;
  /** Нормы — подсказкой на карточке. */
  law: string;
  /** «Каждый год» или «при приёме на работу». */
  recurrence: string;
}

/** Тема библиотеки в переводе страницы: название варианта для переключателя. */
export interface LibraryTopicOption {
  category: BriefingCategory;
  variant: BriefingTemplateVariant;
  title: string;
}

export interface BriefingFormLabels extends RolePickerLabels {
  presetsTitle: string;
  presetsHint: string;
  customTitle: string;
  category: string;
  title: string;
  date: string;
  instructor: string;
  /** Подсказка, когда среди сотрудников нет совпадений. */
  nothingFound: string;
  topics: string;
  material: string;
  materialFailed: string;
  /** Файл тяжелее потолка хранилища. */
  materialTooLarge: string;
  /** Формат не из списка (не PDF, не презентация, не документ). */
  materialWrongType: string;
  submit: string;
  rolesRequired: string;
  /** Шаги мастера — надписи в шапке. */
  step1: string;
  step2: string;
  step3: string;
  next: string;
  back: string;
  /** Выбор источника материала. */
  fromLibrary: string;
  ownFile: string;
  /** «Взять» — кнопка, которая кладёт копию образца в материалы ведомости. */
  take: string;
  /** «Это образец — дополните под своё предприятие». */
  sampleNote: string;
  variantLabel: string;
  languageLabel: string;
  /** «редакция» — слово перед датой. */
  stand: string;
  /** Для этого языка редакции нет, предлагается немецкая. */
  noEdition: string;
  /** Для этой темы образца в библиотеке нет вовсе. */
  noTemplate: string;
  /** Вариант ещё не выбран — бланки у доставки, мастерской и офиса разные. */
  pickVariant: string;
  /** «Пришли по ссылке: {name}» — человек, ради которого открыли форму. */
  preselected: string;
  /** «Долг по этой теме: {names}» */
  debts: string;
}

export function BriefingForm({
  roster,
  roleOptions,
  categoryOptions,
  presetOptions,
  instructorNames,
  today,
  orgId,
  templates,
  topicOptions,
  initialCategory,
  initialVariant,
  initialTemplateId,
  initialEmployeeId,
  templateLocale,
  debtsByCategory,
  labels,
}: {
  roster: RosterPerson[];
  roleOptions: { value: JobRole; label: string }[];
  categoryOptions: { value: BriefingCategory; label: string }[];
  presetOptions: PresetOption[];
  /** ФИО сотрудников — подсказки к полю «кто проводит», не ограничение. */
  instructorNames: string[];
  today: string;
  /** Нужен для пути в бакете: файл грузится из браузера, мимо лимита server action. */
  orgId: string;
  /** Реестр редакций без путей в бакете: экрану нужны дата, версия и id. */
  templates: TemplateBrowserRow[];
  topicOptions: LibraryTopicOption[];
  initialCategory: BriefingCategory | null;
  initialVariant: BriefingTemplateVariant | null;
  initialTemplateId: string | null;
  /** Человек из ссылки (карта покрытия, напоминание): его должность отмечается сама. */
  initialEmployeeId: string | null;
  /** Язык бланка по умолчанию — язык того, кто заводит инструктаж. */
  templateLocale: TemplateLocale;
  /** У кого долг по теме: id сотрудников, имена берутся из `roster`. */
  debtsByCategory: Partial<Record<BriefingCategory, string[]>>;
  labels: BriefingFormLabels;
}) {
  const { tError, locale } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const preselected = useMemo(
    () => (initialEmployeeId ? (roster.find((p) => p.id === initialEmployeeId) ?? null) : null),
    [initialEmployeeId, roster],
  );

  // Форма открывается на теме из ссылки, иначе на первой обязательной: так
  // выглядит обычный день — фирма проводит годовой инструктаж, а не выдумывает
  // свой.
  const start = useMemo(
    () => presetOptions.find((p) => p.category === initialCategory) ?? presetOptions[0] ?? null,
    [presetOptions, initialCategory],
  );

  // Редакция из ссылки «Использовать» в библиотеке. Не отдельный «выбор,
  // перебивающий переключатели», а ПРОСТО начальные значения варианта и языка:
  // иначе смена языка в форме ничего бы не меняла — человек жал бы RU и
  // продолжал получать немецкий бланк, выбранный ссылкой.
  const linkTemplate = initialTemplateId
    ? (templates.find((x) => x.id === initialTemplateId) ?? null)
    : null;

  const [step, setStep] = useState<1 | 2>(1);
  const [presetNo, setPresetNo] = useState<number | null>(start?.no ?? null);
  const [category, setCategory] = useState<BriefingCategory>(
    start?.category ?? categoryOptions[0]?.value ?? "arbeitsschutz",
  );
  const [title, setTitle] = useState(start?.title ?? "");
  const [topics, setTopics] = useState(start?.content ?? "");
  const [briefingDate, setBriefingDate] = useState(today);
  const [instructor, setInstructor] = useState("");
  // Должность человека из ссылки отмечена сразу: за ним и пришли, а снять
  // галочку дешевле, чем догадаться её поставить.
  const [roles, setRoles] = useState<JobRole[]>(preselected ? [preselected.job_role] : []);
  // Свой файл: он грузится в хранилище сразу, до создания записи.
  const [material, setMaterial] = useState<UploadedMaterial | null>(null);
  // Образец библиотеки: ВЫБОР, а не копия. Копию делает сервер при создании
  // ведомости — иначе каждое раздумье оставляло бы файл-сироту в бакете фирмы.
  const [picked, setPicked] = useState<TemplateBrowserRow | null>(null);
  const [uploading, setUploading] = useState(false);

  // Источник материала. По умолчанию библиотека — ради неё эта фаза и делалась;
  // свой файл остаётся рядом одним нажатием.
  const [source, setSource] = useState<"library" | "file">("library");
  const [variant, setVariant] = useState<BriefingTemplateVariant>(
    initialVariant ??
      linkTemplate?.variant ??
      (preselected ? variantOf(topicOptions, category, preselected.job_role) : ""),
  );
  const [libLocale, setLibLocale] = useState<TemplateLocale>(
    linkTemplate ? templateLocaleFor(linkTemplate.locale) : templateLocale,
  );

  const field = "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm";
  const card = (active: boolean) =>
    `min-h-11 rounded-xl border p-3 text-left ${
      active ? "border-accent bg-accent/10" : "border-border bg-background"
    }`;
  const chip = (active: boolean) =>
    `min-h-9 rounded-full border px-3 text-sm ${
      active ? "border-transparent bg-accent text-accent-foreground font-medium" : "border-border text-muted-foreground"
    }`;

  /** Варианты темы в библиотеке: у годовой их три, у разовых — один безымянный. */
  const variants = useMemo(
    () => topicOptions.filter((x) => x.category === category),
    [topicOptions, category],
  );

  // Редакция, которую предлагает библиотека для выбранной темы, варианта и
  // языка. `pickTemplate` тот же, что на экране библиотеки и в приёмном потоке:
  // ответ на «какой файл дать» в программе один.
  const offered = useMemo(
    () =>
      variants.length === 0
        ? null
        : pickTemplate(templates, { category, variant, locale: libLocale }),
    [templates, variants.length, category, variant, libLocale],
  );

  const debtNames = useMemo(() => {
    const ids = new Set(debtsByCategory[category] ?? []);
    return roster.filter((p) => ids.has(p.id)).map((p) => p.full_name);
  }, [debtsByCategory, category, roster]);

  /**
   * Материал привязан к теме, варианту и языку. Сменилось любое из трёх —
   * прежний выбор к новой теме не относится, и его снимаем молча: без этого
   * водительский бланк оставался «материалом» ведомости о защите данных, а
   * Nachweis печатал бы, что учили именно по нему (ревью 20.09).
   */
  function resetMaterial() {
    setMaterial(null);
    setPicked(null);
  }

  function choosePreset(p: PresetOption) {
    setPresetNo(p.no);
    setCategory(p.category);
    setTitle(p.title);
    setTopics(p.content);
    // Тема сменилась — прежний вариант к ней не относится: водительский бланк
    // под «защитой данных» был бы материалом не по теме.
    setVariant(preselected ? variantOf(topicOptions, p.category, preselected.job_role) : "");
    resetMaterial();
  }

  function chooseCustom() {
    setPresetNo(null);
    // Поля черновика очищаем: чужой текст, оставшийся в своей ведомости, попал
    // бы в Nachweis как содержание проведённого инструктажа.
    const own = categoryOptions.find((o) => !presetOptions.some((p) => p.category === o.value));
    setCategory(own?.value ?? categoryOptions[0]?.value ?? "arbeitsschutz");
    setTitle("");
    setTopics("");
    setVariant("");
    resetMaterial();
    setSource("file");
  }

  function submit() {
    setError(null);
    if (roles.length === 0) {
      setError(labels.rolesRequired);
      return;
    }
    startTransition(async () => {
      try {
        const created = await createBriefing({
          category,
          title: title.trim(),
          content_summary: topics.trim(),
          briefing_date: briefingDate,
          instructor_name: instructor.trim(),
          job_roles: roles,
          material_path: material?.path ?? null,
          material_name: material?.name ?? null,
          // Копию образца делает сервер: отсюда уезжает только id редакции и
          // вариант, который человек видел на экране, — по ним сервер сверяет,
          // что бланк той же темы.
          material_template_id: picked?.id ?? null,
          material_variant: picked ? variant : null,
        });
        // createBriefing возвращает { id, participants } — уводим сразу в карточку.
        router.push(`/compliance-management/briefings/${created.id}`);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  return (
    <div className="space-y-4">
      {/* Шапка мастера: где человек сейчас и что будет дальше. Третий шаг
          серый — он начнётся после создания, на обходе. */}
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {[labels.step1, labels.step2, labels.step3].map((name, i) => (
          <li key={name} className="flex items-center gap-2">
            {i > 0 && <span className="text-muted-foreground">→</span>}
            <span
              aria-current={step === i + 1 ? "step" : undefined}
              className={
                step === i + 1
                  ? "rounded-full bg-accent px-2 py-0.5 font-medium text-accent-foreground"
                  : "text-muted-foreground"
              }
            >
              <span className="tabular-nums">{i + 1}</span> {name}
            </span>
          </li>
        ))}
      </ol>

      {step === 1 && (
        <>
          <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold">{labels.presetsTitle}</h2>
              <p className="text-xs text-muted-foreground">{labels.presetsHint}</p>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {presetOptions.map((p) => (
                <button
                  key={p.no}
                  type="button"
                  aria-pressed={presetNo === p.no}
                  onClick={() => choosePreset(p)}
                  className={card(presetNo === p.no)}
                >
                  <span className="flex items-baseline gap-2">
                    <span className="text-xs tabular-nums text-muted-foreground">{p.no}</span>
                    <span className="text-sm font-medium">{p.title}</span>
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">{p.law}</span>
                  {/* Периодичность решает, вернётся ли тема через год: годовой цикл
                      только у общего инструктажа, остальные три — при приёме. */}
                  <span className="mt-1 block text-xs text-muted-foreground">{p.recurrence}</span>
                </button>
              ))}

              <button
                type="button"
                aria-pressed={presetNo === null}
                onClick={chooseCustom}
                className={card(presetNo === null)}
              >
                <span className="text-sm font-medium">{labels.customTitle}</span>
              </button>
            </div>

            {/* Список тем нужен только своему инструктажу: у готовой темы категория
                уже выбрана карточкой, и второй выбор рядом только путал бы. */}
            {presetNo === null && (
              <label className="block space-y-1">
                <span className="text-sm font-medium">{labels.category}</span>
                <select
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value as BriefingCategory);
                    resetMaterial();
                  }}
                  className={field}
                >
                  {categoryOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </section>

          <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
            <label className="block space-y-1">
              <span className="text-sm font-medium">{labels.title}</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} className={field} />
            </label>

            <label className="block space-y-1">
              <span className="text-sm font-medium">{labels.date}</span>
              <input
                type="date"
                value={briefingDate}
                onChange={(e) => setBriefingDate(e.target.value)}
                className={`${field} tabular-nums`}
              />
            </label>

            {/* Имя, а не ссылка на сотрудника: оно печатается в Nachweis и не должно
                меняться задним числом, а инструктаж бывает и от внешнего
                специалиста, которого в списке нет. */}
            <div className="space-y-1">
              <span className="text-sm font-medium">{labels.instructor}</span>
              <InstructorField
                value={instructor}
                onChange={setInstructor}
                names={instructorNames}
                nothingFound={labels.nothingFound}
              />
            </div>

            <label className="block space-y-1">
              <span className="text-sm font-medium">{labels.topics}</span>
              <textarea
                value={topics}
                onChange={(e) => setTopics(e.target.value)}
                rows={3}
                className={field}
              />
            </label>
          </div>

          <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
            <span className="text-sm font-medium">{labels.material}</span>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={source === "library"}
                disabled={variants.length === 0}
                onClick={() => {
                  setSource("library");
                  resetMaterial();
                }}
                className={`${chip(source === "library")} disabled:opacity-40`}
              >
                {labels.fromLibrary}
              </button>
              <button
                type="button"
                aria-pressed={source === "file"}
                onClick={() => {
                  setSource("file");
                  resetMaterial();
                }}
                className={chip(source === "file")}
              >
                {labels.ownFile}
              </button>
            </div>

            {source === "library" &&
              (variants.length === 0 ? (
                <p className="text-xs text-muted-foreground">{labels.noTemplate}</p>
              ) : (
                <div className="space-y-2">
                  {/* Вариант — только там, где их несколько: у разовых тем один
                      бланк, и переключатель из одной кнопки только мешает. */}
                  {variants.length > 1 && (
                    <div className="space-y-1">
                      <span className="text-xs text-muted-foreground">{labels.variantLabel}</span>
                      <div className="flex flex-wrap gap-2">
                        {variants.map((v) => (
                          <button
                            key={v.variant}
                            type="button"
                            aria-pressed={variant === v.variant}
                            onClick={() => {
                              setVariant(v.variant);
                              resetMaterial();
                            }}
                            className={chip(variant === v.variant)}
                          >
                            {v.title}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">{labels.languageLabel}</span>
                    <div className="flex flex-wrap gap-2">
                      {TEMPLATE_LOCALES.map((l) => (
                        <button
                          key={l}
                          type="button"
                          aria-pressed={libLocale === l}
                          onClick={() => {
                            setLibLocale(l);
                            resetMaterial();
                          }}
                          className={`${chip(libLocale === l)} uppercase`}
                        >
                          {l}
                        </button>
                      ))}
                    </div>
                  </div>

                  {!offered && variant === "" && variants.length > 1 ? (
                    /* Вариант не выбран — сказать это прямо. «Материала нет»
                       здесь было бы неправдой: бланки есть, не выбран вариант,
                       и человек уходил за своим файлом (ревью 20.09). */
                    <p className="text-xs text-muted-foreground">{labels.pickVariant}</p>
                  ) : offered ? (
                    <div className="space-y-1">
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {labels.stand} {formatDate(offered.edition_date, "UTC", locale)} · {offered.version_label}
                        {offered.locale !== libLocale ? ` · ${labels.noEdition}` : ""}
                      </p>
                      {/* «Взять» только ОТМЕЧАЕТ бланк: копия в хранилище фирмы
                          появится при создании ведомости. Человек ещё
                          передумает и сменит тему — сироте в бакете взяться
                          неоткуда. */}
                      <button
                        type="button"
                        aria-pressed={picked?.id === offered.id}
                        onClick={() => setPicked(offered)}
                        className={`min-h-11 rounded-xl border px-4 text-sm font-medium ${
                          picked?.id === offered.id
                            ? "border-transparent bg-accent text-accent-foreground"
                            : "border-accent text-accent"
                        }`}
                      >
                        {labels.take}
                      </button>
                      {/* Оговорка стоит рядом с кнопкой, а не внизу страницы:
                          её читают в момент выбора, а не после. */}
                      <p className="text-xs text-muted-foreground">{labels.sampleNote}</p>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">{labels.noTemplate}</p>
                  )}
                </div>
              ))}

            {/* Свой файл грузится СРАЗУ, до создания записи: он идёт напрямую в
                Storage (за лимитом тела server action), а в запись уезжают только
                путь и имя. Имя печатается в Nachweis, поэтому храним как есть. */}
            {source === "file" && (
              <input
                type="file"
                accept=".pdf,.ppt,.pptx,.doc,.docx"
                disabled={uploading || pending}
                className={field}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setError(null);
                  setUploading(true);
                  try {
                    setMaterial(await uploadBriefingMaterial(orgId, file));
                    // Свой файл — не образец: след редакции снимаем, иначе
                    // Nachweis соврёт, что учили по бланку KEPwise.
                    setPicked(null);
                  } catch (err) {
                    setMaterial(null);
                    setPicked(null);
                    // Причина отказа должна быть названа: «не получилось» на файле в
                    // 28 МБ оставляет человека гадать, что он сделал не так.
                    const code = err instanceof Error ? err.message : "";
                    setError(
                      code === "file_too_large"
                        ? labels.materialTooLarge
                        : code === "file_type_unsupported"
                          ? labels.materialWrongType
                          : labels.materialFailed,
                    );
                  } finally {
                    setUploading(false);
                  }
                }}
              />
            )}

            {/* Что именно уедет в ведомость — вслух: имя образца то же, что
                напечатается в Nachweis. */}
            {picked && (
              <p className="text-xs text-muted-foreground">{templateDisplayName(picked, locale)}</p>
            )}
            {material && <p className="text-xs text-muted-foreground">{material.name}</p>}
          </div>

          {error && <p className="text-sm text-danger">{error}</p>}

          <button
            type="button"
            onClick={() => setStep(2)}
            className="min-h-11 w-full rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground"
          >
            {labels.next}
          </button>
        </>
      )}

      {step === 2 && (
        <>
          <div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
            <RolePicker
              roster={roster}
              roleOptions={roleOptions}
              selected={roles}
              onChange={setRoles}
              briefingDate={briefingDate}
              labels={labels}
            />

            {/* Ради кого открыли форму — вслух: должность отмечена сама, но
                человек должен видеть, что в ведомость попал именно он. */}
            {preselected && (
              <p className="text-xs text-muted-foreground">
                {labels.preselected.replace("{name}", preselected.full_name)}
              </p>
            )}

            {/* Кто по этой теме должен — из той же карты покрытия, что на
                обзоре: чтобы не забыть никого и не звать лишних. */}
            {debtNames.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {labels.debts.replace("{names}", debtNames.join(", "))}
              </p>
            )}
          </div>

          {error && <p className="text-sm text-danger">{error}</p>}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="min-h-11 rounded-xl border border-border px-4 text-sm font-medium"
            >
              {labels.back}
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={pending}
              className="min-h-11 flex-1 rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
            >
              {labels.submit}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Вариант темы по должности человека, ради которого открыли форму.
 *
 * Правило живёт в `variantForJobRole`, но у темы без вариантов (разовые при
 * приёме) вариант всегда пустой — иначе экран предложил бы «водительский бланк
 * защиты данных», которого не существует.
 *
 * Должность, которая варианта не задаёт («другое», пусто), оставляет выбор
 * ЧЕЛОВЕКУ: пустая строка, и экран просит выбрать. До 20.09 здесь подставлялся
 * первый вариант списка — водительский, — и кладовщик получал бланк о
 * доставке посылок, не заметив подмены. Так же поступает приём на работу
 * (`needsVariant` в hiring-briefing-form).
 */
function variantOf(
  topicOptions: LibraryTopicOption[],
  category: BriefingCategory,
  role: JobRole,
): BriefingTemplateVariant {
  const own = topicOptions.filter((x) => x.category === category);
  if (own.length <= 1) return own[0]?.variant ?? "";
  const byRole = variantForJobRole(role);
  return own.some((x) => x.variant === byRole) ? byRole : "";
}
