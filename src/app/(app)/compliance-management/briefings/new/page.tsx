// Создание инструктажа — мастер в два шага (§ 3.2 спека библиотеки). Страница
// только собирает данные и подписи для формы: состав ведомости считает
// `participantsFor` в браузере, потому что он зависит от даты, которую человек
// меняет здесь же.
//
// Сюда приходят по ссылке из нескольких мест, и все параметры адреса — оттуда:
// `category` и `employee` — из карты покрытия, карточки сотрудника и
// напоминаний; `group`, `category`, `variant`, `template`, `lang` — из кнопки
// «Провести» у темы в группе (спек 28.09, § 4.4). Ни один не является правом:
// гард стоит выше, а сами значения проверяет сервер при создании.
//
// Режим «Кто» при открытии: пришли за человеком — «Сотрудники» с ним одним;
// из Einarbeitung — «Сотрудники»; из Jährliche и без группы — «Должности».
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, canEditModule, hasModuleAccess, hasModuleEditRight } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, type Locale } from "@/lib/i18n/messages";
import {
  BriefingForm,
  type BriefingFormLabels,
  type LibraryTopicOption,
} from "@/components/briefings/briefing-form";
import type { RosterPerson } from "@/components/briefings/role-picker";
import { BRIEFING_CATEGORY_KEY as CATEGORY_KEY } from "@/lib/briefings/labels";
import { BRIEFING_PRESETS } from "@/lib/briefings/presets";
import { getCoverage, listOpenDraftSeats } from "@/lib/briefings/query";
import { coverageMap } from "@/lib/briefings/coverage";
import { topicStatus } from "@/lib/briefings/rules";
import { listTemplates } from "@/lib/briefings/template-copy-server";
import {
  LIBRARY_TOPICS,
  TEMPLATE_LOCALES,
  templateLocaleFor,
  toBrowserRow,
  type TemplateBrowserRow,
  type TemplateLocale,
} from "@/lib/briefings/template-library";
import { isBriefingGroup } from "@/lib/briefings/groups";
import type { OpenSeat, PersonTopicState } from "@/components/briefings/people-picker";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";
import {
  BRIEFING_CATEGORIES,
  BRIEFING_TEMPLATE_VARIANTS,
  JOB_ROLES,
  type BriefingCategory,
  type BriefingTemplateVariant,
  type JobRole,
} from "@/types/database";

/** Строка сотрудника для пересчёта состава в браузере. */
interface RosterRow {
  id: string;
  full_name: string;
  job_role: JobRole;
  is_active: boolean;
  employed_since: string | null;
  internship_started_on: string | null;
  employed_until: string | null;
  archived_at: string | null;
}

const UUID_RE = /^[0-9a-f-]{36}$/i;

function labelsFor(locale: Locale): BriefingFormLabels {
  return {
    presetsTitle: t(locale, "briefingPresetsTitle"),
    presetsHint: t(locale, "briefingPresetsHint"),
    customTitle: t(locale, "briefingCustomTitle"),
    rolesTitle: t(locale, "briefingFormRoles"),
    includedTemplate: t(locale, "briefingFormIncluded"),
    excludedTemplate: t(locale, "briefingFormExcluded"),
    reasonNotWorking: t(locale, "briefingExcludedNotWorking"),
    reasonOtherRole: t(locale, "briefingExcludedOtherRole"),
    hide: t(locale, "hide"),
    category: t(locale, "briefingFormCategory"),
    title: t(locale, "briefingFormTitle"),
    date: t(locale, "briefingFormDate"),
    instructor: t(locale, "briefingFormInstructor"),
    nothingFound: t(locale, "nothingFound"),
    topics: t(locale, "briefingFormTopics"),
    material: t(locale, "briefingFormMaterial"),
    materialFailed: t(locale, "briefingMaterialFailed"),
    materialTooLarge: t(locale, "briefingMaterialTooLarge"),
    materialWrongType: t(locale, "briefingMaterialWrongType"),
    submit: t(locale, "briefingFormCreate"),
    rolesRequired: t(locale, "briefingFormRolesRequired"),
    step1: t(locale, "briefingStepTopic"),
    step2: t(locale, "briefingStepPeople"),
    step3: t(locale, "briefingStepRound"),
    next: t(locale, "briefingStepNext"),
    back: t(locale, "back"),
    fromLibrary: t(locale, "briefingMaterialFromLibrary"),
    ownFile: t(locale, "briefingMaterialOwnFile"),
    take: t(locale, "briefingLibTake"),
    sampleNote: t(locale, "briefingLibSampleNote"),
    variantLabel: t(locale, "briefingLibVariant"),
    pickVariant: t(locale, "briefingLibPickVariant"),
    languageLabel: t(locale, "language"),
    stand: t(locale, "briefingLibStand"),
    noEdition: t(locale, "briefingLibNoEdition"),
    noTemplate: t(locale, "briefingLibNoTemplate"),
    preselected: t(locale, "briefingWizPreselected"),
    debts: t(locale, "briefingWizDebts"),
    whoTitle: t(locale, "briefingPickWho"),
    modePeople: t(locale, "briefingPickModePeople"),
    modeRoles: t(locale, "briefingPickModeRoles"),
    pickAlreadyHave: t(locale, "briefingPickAlreadyHave"),
    pickRequired: t(locale, "briefingPickNobodySelected"),
    topicLocked: t(locale, "briefingFormCategory"),
    topicChange: t(locale, "briefingPickTopicChange"),
    pickAll: t(locale, "briefingPickAll"),
    pickAllWithout: t(locale, "briefingPickAllWithout"),
    pickNone: t(locale, "briefingPickNone"),
    pickSelected: t(locale, "briefingPickSelected"),
    pickSignedOn: t(locale, "briefingPickSignedOn"),
    pickValidUntil: t(locale, "briefingPickValidUntil"),
    pickOpen: t(locale, "briefingPickOpen"),
    pickOpenLink: t(locale, "briefingPickOpenLink"),
    pickStartsOn: t(locale, "briefingPickStartsOn"),
    pickLeavesOn: t(locale, "briefingPickLeavesOn"),
    pickNoSignature: t(locale, "briefingPickNoSignature"),
    pickHiddenDismissed: t(locale, "briefingPickHiddenDismissed"),
    pickNobody: t(locale, "briefingPickNobody"),
    pickOtherRoles: t(locale, "briefingPickOtherRoles"),
    search: t(locale, "briefingRoundSearch"),
    pickNoRepeat: t(locale, "briefingPickNoRepeat"),
    pickOtherForm: t(locale, "briefingOtherForm"),
  };
}

export default async function NewBriefingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Создание — только с правом записи: смотреть список можно и read-only.
  // Без модуля — прочь, как везде. С модулем, но без записи (просмотр или
  // подписка только для чтения) — не молчаливый редирект, а причина словами
  // (BS8): человек пришёл по ссылке «Провести» из закладки или «Что нового».
  if (!hasModuleAccess(session, "compliance")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  if (!canEditModule(session, "compliance")) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">{t(locale, "briefingsNew")}</h1>
        <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          {t(locale, hasModuleEditRight(session, "compliance") ? "briefingSubReadOnly" : "briefingViewOnly")}
        </p>
        <Link href="/compliance-management/briefings" className="block text-sm text-muted-foreground underline">
          {t(locale, "back")}
        </Link>
      </div>
    );
  }

  const supabase = await createClient();
  const today = todayIn(session.organization.timezone);
  const orgId = session.organization.id;

  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const askedCategory = one(params.category);
  const askedVariant = one(params.variant);
  const askedTemplate = one(params.template);
  const askedEmployee = one(params.employee);
  const askedGroup = one(params.group);
  const askedLang = one(params.lang);
  const group = isBriefingGroup(askedGroup) ? askedGroup : null;

  // Своя выборка, а не getBriefingEmployees: там нет имени, зато есть дата
  // рождения — в payload страницы ей делать нечего. Цикл 6/12 месяцев считает
  // сервер при создании, интерфейсу он не нужен.
  //
  // Три независимых чтения — одной волной, а не ступенями: карта покрытия
  // нужна ради подсказки «у этих людей долг», реестр редакций — ради выбора
  // материала, и ждать их по очереди значит платить за это первым байтом.
  const [roster, coverage, templates, seats] = await Promise.all([
    readAll<RosterRow>((a, b) =>
      supabase
        .from("employees")
        .select(
          "id, full_name, job_role, is_active, employed_since, internship_started_on, employed_until, archived_at",
        )
        .eq("organization_id", orgId)
        .order("full_name")
        .order("id")
        .range(a, b),
    ),
    getCoverage(supabase, orgId, today),
    listTemplates(supabase),
    listOpenDraftSeats(supabase, orgId, today),
  ]);
  if (roster.error) {
    console.error("NewBriefingPage: чтение сотрудников не удалось", roster.error.message);
  }

  const people: RosterPerson[] = roster.data.map((r) => ({
    id: r.id,
    full_name: r.full_name,
    job_role: r.job_role,
    is_active: r.is_active,
    birth_date: null,
    employed_since: r.employed_since,
    internship_started_on: r.internship_started_on,
    employed_until: r.employed_until,
    archived_at: r.archived_at,
  }));

  // Кому по какой теме должны — из той же карты, что на обзоре: два разных
  // ответа на один вопрос на соседних экранах хуже отсутствующей подсказки.
  const map = coverageMap(coverage.employees, coverage.rows, today);
  const debtsByCategory: Partial<Record<BriefingCategory, string[]>> = {};
  // Что у кого подписано — для чипов «подписал / действует до» в «Сотрудниках».
  const topicStates: Partial<Record<BriefingCategory, Record<string, PersonTopicState>>> = {};
  for (const row of map.rows) {
    for (const cell of row.cells) {
      if (cell.status === "n_a" || cell.status === "ok") continue;
      (debtsByCategory[cell.category] ??= []).push(row.employeeId);
    }
  }
  // Состояние темы — у ВСЕХ, а не только у работающих сегодня (DT4): новичок,
  // принятый с первого числа следующего месяца, мог уже пройти приём, и без
  // его подписи в списке он был бы отмечен и проведён второй раз. Правило то же
  // (`topicStatus`), что у карты покрытия.
  const coverageByEmployee = new Map<string, typeof coverage.rows>();
  for (const r of coverage.rows) {
    const list = coverageByEmployee.get(r.employee_id);
    if (list) list.push(r);
    else coverageByEmployee.set(r.employee_id, [r]);
  }
  for (const e of coverage.employees) {
    const mine = coverageByEmployee.get(e.id) ?? [];
    if (mine.length === 0) continue;
    for (const category of BRIEFING_CATEGORIES) {
      const st = topicStatus(e, mine, category, today);
      if (!st.last) continue;
      (topicStates[category] ??= {})[e.id] = {
        lastOn: st.last.briefing_date,
        nextDueOn: st.dueOn,
        ...(st.otherForm ? { otherForm: true } : {}),
      };
    }
  }
  // Незакрытые места: человека в черновике той же темы выбрать нельзя.
  const openSeats: Partial<Record<BriefingCategory, Record<string, OpenSeat>>> = {};
  for (const seat of seats) {
    const byEmployee = (openSeats[seat.category] ??= {});
    if (!byEmployee[seat.employee_id]) {
      byEmployee[seat.employee_id] = { briefingId: seat.briefing_id, date: seat.briefing_date };
    }
  }

  // Путь в бакете в браузер не уезжает: экрану нужны только дата редакции,
  // версия и id — файл открывает сервер после проверки права.
  const browserTemplates: TemplateBrowserRow[] = templates.map(toBrowserRow);

  const topicOptions: LibraryTopicOption[] = LIBRARY_TOPICS.map((topic) => ({
    category: topic.category,
    variant: topic.variant,
    title: t(locale, topic.titleKey),
    audience: topic.audience,
    annual: topic.recurrence === "annual",
  }));
  const validCategory = (BRIEFING_CATEGORIES as string[]).includes(askedCategory);
  const initialEmployeeId = people.some((p) => p.id === askedEmployee) ? askedEmployee : null;
  const initialMode = initialEmployeeId || group === "einarbeitung" ? "people" : "roles";
  const langFromLink: TemplateLocale | null = (TEMPLATE_LOCALES as string[]).includes(askedLang)
    ? (askedLang as TemplateLocale)
    : null;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "briefingsNew")}</h1>
      <BriefingForm
        roster={people}
        roleOptions={JOB_ROLES.map((value) => ({ value, label: t(locale, JOB_ROLE_KEY[value]) }))}
        categoryOptions={BRIEFING_CATEGORIES.map((value) => ({
          value,
          label: t(locale, CATEGORY_KEY[value]),
        }))}
        // Содержание готовых тем — черновик по нормам: его правят под материалы
        // своей фирмы. Переводим здесь, на сервере: форма клиентская, словаря у
        // неё нет.
        presetOptions={BRIEFING_PRESETS.map((p) => ({
          no: p.no,
          category: p.category,
          title: t(locale, p.titleKey),
          content: t(locale, p.contentKey),
          law: p.law,
          recurrence: t(
            locale,
            p.recurrence === "annual" ? "briefingRecurrenceAnnual" : "briefingRecurrenceOnHire",
          ),
        }))}
        // Подсказки к полю «кто проводит»: чаще всего инструктаж ведёт кто-то
        // свой, но вписать можно и внешнего специалиста.
        instructorNames={people.map((p) => p.full_name)}
        today={today}
        orgId={orgId}
        templates={browserTemplates}
        topicOptions={topicOptions}
        // Значения из адреса просеиваем здесь: в форму уходит либо известная
        // тема, либо null — подставлять в состояние то, что пришло строкой,
        // значит однажды получить категорию, которой нет в списке.
        initialCategory={
          (BRIEFING_CATEGORIES as string[]).includes(askedCategory)
            ? (askedCategory as BriefingCategory)
            : null
        }
        initialVariant={
          (BRIEFING_TEMPLATE_VARIANTS as string[]).includes(askedVariant)
            ? (askedVariant as BriefingTemplateVariant)
            : null
        }
        initialTemplateId={UUID_RE.test(askedTemplate) ? askedTemplate : null}
        initialEmployeeId={initialEmployeeId}
        templateLocale={langFromLink ?? templateLocaleFor(locale)}
        debtsByCategory={debtsByCategory}
        initialMode={initialMode}
        topicLocked={Boolean(group) && validCategory}
        topicStates={topicStates}
        openSeats={openSeats}
        labels={labelsFor(locale)}
      />
    </div>
  );
}
