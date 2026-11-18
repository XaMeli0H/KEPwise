// Экран группы инструктажей (спек 28.09, § 4.2–4.3): Einarbeitung или
// Jährliche Unterweisung. Серверный компонент: всё, что здесь есть, — факты и
// ссылки; клиентские только «Скачать» (ссылка подписывается в момент нажатия)
// и поиск новичка.
//
// Сверху — выбор языка бланков (`?lang=`, по умолчанию язык интерфейса, tr/pl
// → DE) и одна оговорка библиотеки на всю страницу. У каждой темы: кому и как
// часто, основание по-немецки, строка состояния по работающим сотрудникам её
// аудитории (из той же карты покрытия, что на обзоре), незакрытая ведомость
// («Продолжить» — выше кнопок: сначала закончить начатое), и две кнопки —
// «Скачать» (право просмотра) и «Провести» (право записи).
import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, canOpenEmployeeCard, getSessionContext, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { getCoverage } from "@/lib/briefings/query";
import { coverageMap } from "@/lib/briefings/coverage";
import { listTemplates } from "@/lib/briefings/template-copy-server";
import {
  TEMPLATE_LOCALES,
  pickTemplate,
  templateLocaleFor,
  type TemplateLocale,
} from "@/lib/briefings/template-library";
import { BRIEFING_GROUP_KEYS, BRIEFING_GROUP_TITLE_KEY, groupTopics, type BriefingGroupKey } from "@/lib/briefings/groups";
import { topicLine } from "@/lib/briefings/group-status";
import { HIRING_CATEGORIES } from "@/lib/briefings/presets";
import { eligibleFor, isStaleDraft, startsAfter } from "@/lib/briefings/rules";
import { JOB_ROLES, type BriefingCategory, type BriefingTemplateVariant, type JobRole } from "@/types/database";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";
import { TemplateDownload } from "./template-download";
import { HireWholePicker, type HireCandidate } from "./hire-whole-picker";

/** Даты тут — дни без времени, форматируются в UTC. */
const DAY_TZ = "UTC";

const BASE = "/compliance-management/briefings";

/** Подпись бланка внутри карточки Gesamtunterweisung — те же слова, что у групп карты покрытия. */
const VARIANT_KEY: Record<string, string> = {
  driver: "briefingCoverageGroupDriver",
  workshop: "briefingCoverageGroupWorkshop",
  office: "briefingCoverageGroupOffice",
};

/** Что это за тема одной фразой — рядом с немецким основанием. */
const ABOUT_KEY: Record<string, string> = {
  "gesamtunterweisung:driver": "briefingLibAboutGesamtDriver",
  "gesamtunterweisung:workshop": "briefingLibAboutGesamtWorkshop",
  "gesamtunterweisung:office": "briefingLibAboutGesamtOffice",
  "datenschutz:": "briefingLibAboutDatenschutz",
  "gleichbehandlung:": "briefingLibAboutGleichbehandlung",
  "ausweispflicht:": "briefingLibAboutAusweispflicht",
  "fahrer_jahresunterweisung:driver": "briefingLibAboutFahrerJahr",
};

interface StaffRow {
  id: string;
  full_name: string;
  job_role: JobRole;
  is_active: boolean;
  birth_date: string | null;
  employed_since: string | null;
  internship_started_on: string | null;
  employed_until: string | null;
  archived_at: string | null;
}

interface DraftRow {
  id: string;
  category: BriefingCategory;
  variant: BriefingTemplateVariant;
  briefing_date: string;
  staff_briefing_participants: { status: string }[] | null;
}

function NamesDetails({ summary, ids, nameOf }: { summary: string; ids: string[]; nameOf: Map<string, string> }) {
  if (ids.length === 0) return <span>{summary}</span>;
  return (
    <details className="inline">
      <summary className="inline cursor-pointer underline decoration-dotted">{summary}</summary>
      <span className="mt-1 block text-xs text-muted-foreground">
        {ids.map((id) => nameOf.get(id) ?? "—").join(", ")}
      </span>
    </details>
  );
}

export async function BriefingGroupView({
  group,
  searchParams,
}: {
  group: BriefingGroupKey;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  // Скачать бланк может и право «просмотр» (решение 20.09), поэтому гард —
  // доступ к модулю, а не право записи.
  if (!hasModuleAccess(session, "compliance")) redirect(homePath(session));

  const locale: Locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "compliance");
  const supabase = await createClient();
  const orgId = session.organization.id;
  const today = todayIn(session.organization.timezone);

  const params = await searchParams;
  const asked = Array.isArray(params.lang) ? params.lang[0] : params.lang;
  const lang: TemplateLocale = (TEMPLATE_LOCALES as string[]).includes(asked ?? "")
    ? (asked as TemplateLocale)
    : templateLocaleFor(locale);

  // Четыре независимых чтения — одной волной.
  const [coverage, templates, drafts, staff] = await Promise.all([
    getCoverage(supabase, orgId, today),
    listTemplates(supabase),
    readAll<DraftRow>((a, b) =>
      supabase
        .from("staff_briefings")
        .select("id, category, variant, briefing_date, staff_briefing_participants(status)")
        .eq("organization_id", orgId)
        .eq("status", "draft")
        .order("briefing_date", { ascending: false })
        .order("id")
        .range(a, b),
    ),
    readAll<StaffRow>((a, b) =>
      supabase
        .from("employees")
        .select(
          "id, full_name, job_role, is_active, birth_date, employed_since, internship_started_on, employed_until, archived_at",
        )
        .eq("organization_id", orgId)
        .order("full_name")
        .order("id")
        .range(a, b),
    ),
  ]);
  if (drafts.error) console.error("BriefingGroupView: черновики не прочитаны", drafts.error.message);
  if (staff.error) console.error("BriefingGroupView: сотрудники не прочитаны", staff.error.message);

  const map = coverageMap(coverage.employees, coverage.rows, today);
  const nameOf = new Map(staff.data.map((e) => [e.id, e.full_name]));
  const topics = groupTopics(group);
  const other = group === "einarbeitung" ? "jaehrlich" : "einarbeitung";
  const langQuery = `lang=${lang}`;

  // «Оформить новичка целиком» (находка F4): работающие и будущие (дата
  // начала позже сегодня) — § 12 ArbSchG велит инструктировать до начала.
  // Сверху — те, у кого нет хоть одной подписи по темам приёма, и будущие.
  const missingHire = new Set(
    map.rows
      .filter((r) => r.cells.some((c) => HIRING_CATEGORIES.includes(c.category) && c.status === "never"))
      .map((r) => r.employeeId),
  );
  const hireCandidates: HireCandidate[] = staff.data
    .filter((e) => eligibleFor(e, today))
    .map((e) => {
      const starts = startsAfter(e, today);
      return {
        id: e.id,
        name: e.full_name,
        role: t(locale, JOB_ROLE_KEY[e.job_role] ?? JOB_ROLE_KEY.other),
        note: starts
          ? tFormat(locale, "briefingPickStartsOn", { date: formatDate(starts, DAY_TZ, locale) })
          : null,
        suggested: Boolean(starts) || missingHire.has(e.id),
      };
    });

  const tile = (active: boolean) =>
    `flex min-h-11 flex-1 items-center justify-center rounded-xl px-3 text-sm font-medium ${
      active ? "bg-accent text-accent-foreground" : "border border-border text-muted-foreground"
    }`;
  const chip = (active: boolean) =>
    `inline-flex min-h-11 min-w-11 items-center justify-center rounded-full px-3 text-sm uppercase ${
      active ? "bg-accent font-medium text-accent-foreground" : "border border-border text-muted-foreground"
    }`;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, BRIEFING_GROUP_TITLE_KEY[group])}</h1>

      {/* Сегмент групп — переключатель внутри раздела: replace, без прыжка
          прокрутки (решение 21.09). */}
      <nav className="flex gap-2" aria-label={t(locale, "briefingsSection")}>
        {BRIEFING_GROUP_KEYS.map((g) => (
          <Link
            key={g}
            href={`${BASE}/${g}?${langQuery}`}
            prefetch="auto"
            replace
            scroll={false}
            aria-current={g === group ? "page" : undefined}
            className={tile(g === group)}
          >
            {t(locale, g === "einarbeitung" ? "briefingGroupEinarbeitungShort" : "briefingGroupJaehrlichShort")}
          </Link>
        ))}
      </nav>

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">{t(locale, "briefingGroupLanguage")}</p>
        <div className="flex flex-wrap gap-2">
          {TEMPLATE_LOCALES.map((l) => (
            <Link
              key={l}
              href={`${BASE}/${group}?lang=${l}`}
              prefetch="auto"
              replace
              scroll={false}
              aria-current={l === lang ? "true" : undefined}
              className={chip(l === lang)}
            >
              {l}
            </Link>
          ))}
        </div>
        {/* Одна оговорка на страницу: повторённая у каждой темы, она перестаёт
            читаться (решение 20.09). */}
        <p className="rounded-2xl border border-dashed border-border p-3 text-xs text-muted-foreground">
          {t(locale, "briefingLibDisclaimer")}
        </p>
      </div>

      {/* Приёмная форма живёт в карточке сотрудника. Права «Инструктажи» её не открывает
          (17.11.2026: ссылка молча уводила на домашний экран), пути внутри раздела нет —
          без права на карточку кнопки нет, а не мёртвый список имён. */}
      {group === "einarbeitung" && canEdit && canOpenEmployeeCard(session) && (
        <HireWholePicker
          candidates={hireCandidates}
          labels={{
            open: t(locale, "briefingGroupHireWhole"),
            hint: t(locale, "briefingGroupHireWholeHint"),
            search: t(locale, "briefingRoundSearch"),
            nobody: t(locale, "briefingPickNobody"),
            nothingFound: t(locale, "nothingFound"),
          }}
        />
      )}

      {topics.map((topic) => {
        const key = `${topic.category}:${topic.variant}`;
        const line = topicLine(map, topic);
        // Черновик по этой теме: той же категории и того же бланка (у
        // Gesamtunterweisung их три). Черновик без известного бланка годится
        // любой карточке своей категории — продолжить его всё равно надо.
        const mine = drafts.data.filter(
          (d) => d.category === topic.category && (!d.variant || !topic.variant || d.variant === topic.variant),
        );
        // Продолжать — только живой черновик (DT1, DT9): забытый (старше двух
        // месяцев) предлагаем аннулировать, пустой — открыть и удалить.
        // «Продолжить» у них вело бы в тупик: у пустого подписывать некого, а
        // старый — уже не тот инструктаж, что прошёл тогда.
        const isEmpty = (d: DraftRow) => !(d.staff_briefing_participants ?? []).some((p) => p.status !== "voided");
        const draft = mine.find((d) => !isStaleDraft(d.briefing_date, today) && !isEmpty(d));
        const stuck = mine.find((d) => d !== draft && (isStaleDraft(d.briefing_date, today) || isEmpty(d)));
        // Бланки карточки: у Gesamtunterweisung три — по должностям (решение
        // владельца 28.09: одна карточка, бланк выбирается внутри), у прочих
        // один. У каждого — «Скачать» на выбранном языке и «Провести» с ним.
        const byRole = topic.variants.length > 1;
        const blanks = topic.variants.map((v) => {
          const pick = pickTemplate(templates, { category: v.category, variant: v.variant, locale: lang });
          return {
            variant: v.variant,
            pick,
            runHref:
              `${BASE}/new?group=${group}&category=${v.category}&variant=${v.variant}&${langQuery}` +
              (pick ? `&template=${pick.id}` : ""),
          };
        });
        const audience =
          topic.audience.length === JOB_ROLES.length
            ? t(locale, "briefingGroupForEveryone")
            : topic.audience.map((r) => t(locale, JOB_ROLE_KEY[r])).join(", ");

        return (
          <div key={key} className="space-y-2">
            <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold">{t(locale, topic.titleKey)}</h3>
                <p className="text-xs text-muted-foreground">
                  {audience} ·{" "}
                  {t(locale, topic.recurrence === "annual" ? "briefingRecurrenceAnnual" : "briefingRecurrenceOnHire")}
                </p>
                {ABOUT_KEY[key] && <p className="text-sm text-muted-foreground">{t(locale, ABOUT_KEY[key])}</p>}
                {/* Основание — по-немецки, без перевода (глоссарий). */}
                <p className="text-xs text-muted-foreground">{topic.lawNote}</p>
              </div>

              <div className="text-sm tabular-nums">
                {line.total === 0 ? (
                  <span className="text-muted-foreground">{t(locale, "briefingGroupNoStaff")}</span>
                ) : group === "einarbeitung" ? (
                  <>
                    {tFormat(locale, "briefingGroupHasOf", { done: line.done, total: line.total })}
                    {line.withoutIds.length > 0 && (
                      <>
                        {" · "}
                        <span className="text-danger">
                          <NamesDetails
                            summary={tFormat(locale, "briefingGroupWithout", { n: line.withoutIds.length })}
                            ids={line.withoutIds}
                            nameOf={nameOf}
                          />
                        </span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    {tFormat(locale, "briefingGroupAnnualLine", {
                      ok: line.ok,
                      soon: line.soon,
                      overdue: line.overdue,
                      never: line.never,
                    })}
                    {line.nearest && (
                      <span className="text-warning">
                        {" · "}
                        {tFormat(locale, "briefingGroupNearest", { date: formatDate(line.nearest, DAY_TZ, locale) })}
                      </span>
                    )}
                    {line.overdueIds.length + line.neverIds.length > 0 && (
                      <span className="block text-xs text-danger">
                        <NamesDetails
                          summary={t(locale, "briefingGroupShowNames")}
                          ids={[...line.overdueIds, ...line.neverIds]}
                          nameOf={nameOf}
                        />
                      </span>
                    )}
                  </>
                )}
              </div>

              {/* Незакрытая ведомость — выше кнопок: сначала закончить начатое,
                  а не заводить вторую (находка F6). */}
              {canEdit && draft && (
                <Link
                  prefetch={false}
                  href={`${BASE}/${draft.id}`}
                  className="flex min-h-11 items-center rounded-xl border border-warning/50 bg-warning/10 px-3 text-sm text-warning"
                >
                  {tFormat(locale, "briefingGroupOpenDraft", {
                    date: formatDate(draft.briefing_date, DAY_TZ, locale),
                  })}
                </Link>
              )}
              {canEdit && stuck && (
                <Link
                  prefetch={false}
                  href={`${BASE}/${stuck.id}`}
                  className="flex min-h-11 items-center rounded-xl border border-dashed border-border px-3 text-sm text-muted-foreground"
                >
                  {tFormat(locale, isEmpty(stuck) ? "briefingEmptyDraft" : "briefingStaleDraft", {
                    date: formatDate(stuck.briefing_date, DAY_TZ, locale),
                  })}
                </Link>
              )}

              {blanks.map((blank) => (
                <div key={blank.variant || "one"} className={byRole ? "space-y-1 border-t border-border pt-2" : "space-y-1"}>
                  {byRole && (
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {t(locale, VARIANT_KEY[blank.variant] ?? "")}
                    </p>
                  )}
                  {!blank.pick ? (
                    <p className="text-xs text-muted-foreground">{t(locale, "briefingGroupNoFile")}</p>
                  ) : blank.pick.locale !== lang ? (
                    <p className="text-xs text-muted-foreground">
                      {tFormat(locale, "briefingGroupFallbackDe", { lang: lang.toUpperCase() })}
                    </p>
                  ) : (
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {t(locale, "briefingLibStand")} {formatDate(blank.pick.edition_date, DAY_TZ, locale)} ·{" "}
                      {blank.pick.version_label}
                    </p>
                  )}
                  <div className="flex gap-2">
                    {blank.pick && (
                      <TemplateDownload
                        templateId={blank.pick.id}
                        label={t(locale, "briefingGroupDownload")}
                        className="min-h-11 flex-1 rounded-xl border border-border px-3 text-sm font-medium hover:bg-muted disabled:opacity-50"
                      />
                    )}
                    {canEdit && (
                      <Link
                        prefetch={false}
                        href={blank.runHref}
                        className="flex min-h-11 flex-1 items-center justify-center rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground"
                      >
                        {t(locale, "briefingGroupRun")}
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </section>
          </div>
        );
      })}

      <Link href={`${BASE}/${other}?${langQuery}`} prefetch="auto" replace scroll={false} className="block text-sm text-muted-foreground underline">
        {t(locale, BRIEFING_GROUP_TITLE_KEY[other])} →
      </Link>
      {/* Обзор (все ведомости, черновики, карта охвата) — с 28.09 с первого экрана
          Compliance ссылки на него нет, а мелкая «← Инструктажи» над заголовком
          терялась: черновик, заведённый по ошибке, было не найти. */}
      <Link href={BASE} prefetch="auto" className="block text-sm text-muted-foreground underline">
        {t(locale, "briefingAllSheetsLink")} →
      </Link>
    </div>
  );
}
