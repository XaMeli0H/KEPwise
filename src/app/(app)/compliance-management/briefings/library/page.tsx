// Библиотека материалов (§ 3.4 спека). Шесть тем, у каждой — четыре языка с
// датой редакции; бланк можно скачать для печати или взять в свой инструктаж.
//
// Материалы ОБЩИЕ для всех фирм (решение владельца 19.09), поэтому сверху стоит
// одна оговорка на всю страницу: программа доказывает ФАКТ проведения, за
// содержание отвечает работодатель (§ 12 ArbSchG, § 5 Gefährdungsbeurteilung).
// Убирать её нельзя — без неё экран выглядит как готовая Gefährdungsbeurteilung,
// которой он не является.
//
// Порядок карточек — из LIBRARY_TOPICS: сначала три годовых по рабочему месту,
// потом три разовых при приёме. Это порядок спека, и он же порядок вопросов
// человека: «что я должен каждый год» → «что при приёме».
import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { listTemplates } from "@/lib/briefings/template-copy-server";
import {
  LIBRARY_TOPICS,
  TEMPLATE_LOCALES,
  pickTemplate,
  type LibraryTopic,
  type TemplateLocale,
  type TemplateRegistryRow,
} from "@/lib/briefings/template-library";
import { TemplateDownload } from "@/components/briefings/template-download";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";

/** Дата редакции — день без времени, поэтому форматируется в UTC. */
const DAY_TZ = "UTC";

/** Что это за тема одной фразой — рядом с немецким основанием. */
const ABOUT_KEY: Record<string, string> = {
  "gesamtunterweisung:driver": "briefingLibAboutGesamtDriver",
  "gesamtunterweisung:workshop": "briefingLibAboutGesamtWorkshop",
  "gesamtunterweisung:office": "briefingLibAboutGesamtOffice",
  "datenschutz:": "briefingLibAboutDatenschutz",
  "gleichbehandlung:": "briefingLibAboutGleichbehandlung",
  "ausweispflicht:": "briefingLibAboutAusweispflicht",
};

function LanguageRow({
  topic,
  lang,
  templates,
  locale,
  canEdit,
}: {
  topic: LibraryTopic;
  lang: TemplateLocale;
  templates: TemplateRegistryRow[];
  locale: Locale;
  canEdit: boolean;
}) {
  // Точное совпадение или немецкий запасной — правило выбора одно на всю
  // программу (`pickTemplate`), и экран не может решить иначе, чем мастер.
  const exact = pickTemplate(templates, { category: topic.category, variant: topic.variant, locale: lang });
  const shown = exact?.locale === lang ? exact : null;
  const fallback = shown ? null : exact;

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/60 py-2 first:border-t-0">
      <span className="w-8 shrink-0 text-xs font-semibold uppercase text-muted-foreground">{lang}</span>
      {shown ? (
        <span className="text-xs tabular-nums text-muted-foreground">
          {t(locale, "briefingLibStand")} {formatDate(shown.edition_date, DAY_TZ, locale)} ·{" "}
          {shown.version_label}
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">
          {fallback ? t(locale, "briefingLibNoEdition") : t(locale, "briefTplNone")}
        </span>
      )}

      {/* Кнопки работают с тем файлом, который реально существует: у языка без
          редакции это немецкий оригинал, о чём строка выше и говорит вслух.
          «Использовать» — только у годовых тем: разовые три заводит приёмный
          поток из карточки человека, и подсказка про него стоит одна на
          карточку, а не повторяется у каждого языка. */}
      {exact && (
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <TemplateDownload templateId={exact.id} label={t(locale, "briefingLibDownload")} />
          {canEdit && topic.recurrence === "annual" && (
            <Link prefetch={false}
              href={`/compliance-management/briefings/new?category=${topic.category}&variant=${topic.variant}&template=${exact.id}`}
              className="min-h-9 rounded-full bg-accent px-3 text-xs font-medium leading-9 text-accent-foreground"
            >
              {t(locale, "briefingLibUse")}
            </Link>
          )}
        </span>
      )}
    </li>
  );
}

export default async function BriefingLibraryPage() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  if (!hasModuleAccess(session, "compliance")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "compliance");
  const supabase = await createClient();
  const templates = await listTemplates(supabase);

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">{t(locale, "briefingLibraryLink")}</h1>
        <Link
          href="/compliance-management/briefings"
          className="text-sm text-muted-foreground underline"
        >
          {t(locale, "back")}
        </Link>
      </div>

      {/* Одна оговорка на всю страницу, а не у каждой карточки: повторённая
          шесть раз, она перестаёт читаться. */}
      <p className="rounded-2xl border border-dashed border-border p-3 text-sm text-muted-foreground">
        {t(locale, "briefingLibDisclaimer")}
      </p>

      {templates.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
          {t(locale, "briefingLibEmpty")}
        </p>
      ) : (
        <div className="space-y-3">
          {LIBRARY_TOPICS.map((topic) => (
            <section key={`${topic.category}:${topic.variant}`} className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold">{t(locale, topic.titleKey)}</h2>
                <p className="text-sm text-muted-foreground">
                  {t(locale, ABOUT_KEY[`${topic.category}:${topic.variant}`] ?? "")}
                </p>
                {/* Основание — по-немецки и без перевода: нормы цитируются так,
                    как их спрашивает проверяющий (глоссарий). */}
                <p className="text-xs text-muted-foreground">{topic.lawNote}</p>
                <p className="text-xs text-muted-foreground">
                  {t(
                    locale,
                    topic.recurrence === "annual"
                      ? "briefingRecurrenceAnnual"
                      : "briefingRecurrenceOnHire",
                  )}
                  {" · "}
                  {tFormat(locale, "briefingLibAudience", {
                    roles: topic.audience.map((r) => t(locale, JOB_ROLE_KEY[r])).join(", "),
                  })}
                </p>
              </div>

              {/* Разовую тему нельзя провести общей ведомостью: она заводится
                  на одного человека приёмным потоком. Говорим это один раз на
                  карточку — и только тому, кто вправе её проводить. */}
              {canEdit && topic.recurrence === "on_hire" && (
                <Link href="/employees" className="block text-xs text-muted-foreground underline">
                  {t(locale, "briefingLibUseHire")}
                </Link>
              )}

              <ul>
                {TEMPLATE_LOCALES.map((lang) => (
                  <LanguageRow
                    key={lang}
                    topic={topic}
                    lang={lang}
                    templates={templates}
                    locale={locale}
                    canEdit={canEdit}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
