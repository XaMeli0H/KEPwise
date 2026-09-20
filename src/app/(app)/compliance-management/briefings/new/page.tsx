// Создание инструктажа (§ 7.2 спека). Страница только собирает данные и
// подписи для формы: состав ведомости считает `participantsFor` в браузере,
// потому что он зависит от даты, которую человек меняет здесь же.
import { redirect } from "next/navigation";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, type Locale } from "@/lib/i18n/messages";
import { BriefingForm, type BriefingFormLabels } from "@/components/briefings/briefing-form";
import type { RosterPerson } from "@/components/briefings/role-picker";
import { BRIEFING_CATEGORY_KEY as CATEGORY_KEY } from "@/lib/briefings/labels";
import { BRIEFING_PRESETS } from "@/lib/briefings/presets";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";
import { BRIEFING_CATEGORIES, JOB_ROLES, type JobRole } from "@/types/database";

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
  };
}

export default async function NewBriefingPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Создание — только с правом записи: смотреть список можно и read-only.
  if (!canEditModule(session, "compliance")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const supabase = await createClient();
  const today = todayIn(session.organization.timezone);

  // Своя выборка, а не getBriefingEmployees: там нет имени, зато есть дата
  // рождения — в payload страницы ей делать нечего. Цикл 6/12 месяцев считает
  // сервер при создании, интерфейсу он не нужен.
  const roster = await readAll<RosterRow>((a, b) =>
    supabase
      .from("employees")
      .select(
        "id, full_name, job_role, is_active, employed_since, internship_started_on, employed_until, archived_at",
      )
      .eq("organization_id", session.organization!.id)
      .order("full_name")
      .order("id")
      .range(a, b),
  );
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
        orgId={session.organization.id}
        labels={labelsFor(locale)}
      />
    </div>
  );
}
