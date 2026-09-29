// Обход со сбором подписей (§ 7.4 спека). Страница только читает ведомость и
// собирает тексты листа подтверждения на всех шести языках: подписывает
// человек, чей язык не обязан совпадать с языком менеджера, а выбор языка
// делается уже в браузере, на самом листе.
import { localizedBriefingTitle } from "@/lib/briefings/title-i18n";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import {
  getSessionContext,
  hasModuleAccess,
  hasModuleEditRight,
  isAdmin,
  canEditModule,
} from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { LOCALES, resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { getBriefing, getEmployeeBriefings, getRoundList } from "@/lib/briefings/query";
import { RoundView, type RoundLabels, type RoundRow } from "@/components/briefings/round-view";
import type { ConfirmSheetTexts } from "@/components/briefings/confirm-sheet";

function sheetTextsFor(locale: Locale, title: string, day: string): ConfirmSheetTexts {
  return {
    title: localizedBriefingTitle(title, locale),
    date: formatDate(day, "UTC", locale),
    sentence: t(locale, "briefingConfirmSentence"),
    byLabel: t(locale, "briefingConfirmBy"),
    langLabel: t(locale, "briefingConfirmLang"),
    done: t(locale, "briefingConfirmDone"),
    clear: t(locale, "clear"),
    fullscreen: t(locale, "signatureFullscreen"),
    cancel: t(locale, "cancel"),
  };
}

export default async function BriefingRoundPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) {
    redirect(homePath(session));
  }
  const { id } = await params;
  const locale = resolveLocale(session.profile?.locale);
  const supabase = await createClient();
  const orgId = session.organization.id;

  const [briefing, roster] = await Promise.all([
    getBriefing(supabase, orgId, id),
    getRoundList(supabase, orgId, id),
  ]);
  if (!briefing) notFound();

  // Закрытую и аннулированную ведомость не правят — стражи базы всё равно
  // откажут, поэтому кнопок не показываем вовсе (интерфейс не обещает того,
  // чего не даст).
  const editable = briefing.status === "draft" && canEditModule(session, "compliance");

  // Приёмный инструктаж — это четыре ведомости по одному человеку, а обход
  // умеет вести только по людям ВНУТРИ одной. Без этой ссылки человек
  // подписывал первую тему, возвращался в карточку и уходил, а три оставались
  // черновиками — то есть непроведёнными.
  //
  // Только с правом записи раздела (QA-12): зовущая кнопка «Следующая тема»
  // без права вела на обход, где отмечать нельзя. Не по `editable` — он ложен
  // у любой не-черновой ведомости, а ссылка нужна как раз после закрытия.
  const hireOpen =
    briefing.hire_employee_id && briefing.status !== "draft" && canEditModule(session, "compliance")
      ? (
          await getEmployeeBriefings(
            supabase,
            orgId,
            briefing.hire_employee_id,
            todayIn(session.organization.timezone),
          )
        ).filter((r) => r.openBriefingId)
      : [];

  const rows: RoundRow[] = roster.map((r) => ({
    id: r.id,
    employee_name: r.employee_name,
    status: r.status,
    absent_reason: r.absent_reason,
  }));

  const labels: RoundLabels = {
    onlyPending: t(locale, "briefingRoundOnlyPending"),
    search: t(locale, "briefingRoundSearch"),
    progressTemplate: t(locale, "briefingSignedOf"),
    markPaper: t(locale, "briefingMarkPaper"),
    markAbsent: t(locale, "briefingMarkAbsent"),
    signNow: t(locale, "briefingSignNow"),
    markPaperShort: t(locale, "briefingMarkPaperShort"),
    absentConfirm: t(locale, "briefingAbsentConfirm"),
    cancel: t(locale, "cancel"),
    confirm: t(locale, "confirm"),
    reopen: t(locale, "briefingRoundReopen"),
    voidSignature: t(locale, "briefingSignAgain"),
    reasonPlaceholder: t(locale, "briefingReasonPlaceholder"),
    statusSigned: t(locale, "briefingStatusSigned"),
    statusPaper: t(locale, "briefingStatusPaper"),
    statusAbsent: t(locale, "briefingStatusAbsent"),
    statusPending: t(locale, "briefingStatusPending"),
    // Почему обход только для чтения (BS7): «Закрыта» у черновика без права
    // было неправдой — называем настоящую причину.
    closed:
      briefing.status === "closed"
        ? t(locale, "briefingStatusClosed")
        : briefing.status === "annulled"
          ? t(locale, "briefingStatusAnnulled")
          : hasModuleEditRight(session, "compliance")
            ? t(locale, "briefingSubReadOnly")
            : t(locale, "briefingViewOnly"),
    scanTooLarge: t(locale, "briefingScanTooLarge"),
    finishTitle: t(locale, "briefingRoundFinishTitle"),
    finishHint: t(locale, "briefingRoundFinishHint"),
    finishButton: t(locale, "briefingRoundFinishButton"),
    emptyRoster: t(locale, "briefingRoundEmptyRoster"),
    toCard: t(locale, "briefingRoundToCard"),
    noPending: t(locale, "briefingRoundNoPending"),
    showAll: t(locale, "briefingRoundShowAll"),
  };

  // Язык менеджера первым: чаще всего подписывают на нём, остальные — рядом.
  const locales: Locale[] = [locale, ...LOCALES.filter((l) => l !== locale)];
  const sheetTexts = Object.fromEntries(
    LOCALES.map((l) => [l, sheetTextsFor(l, briefing.title, briefing.briefing_date)]),
  ) as Record<
    Locale,
    ConfirmSheetTexts
  >;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "briefingRoundTitle")}</h1>
        <p className="text-sm text-muted-foreground">
          {localizedBriefingTitle(briefing.title, locale)} ·{" "}
          <span className="tabular-nums">{formatDate(briefing.briefing_date, "UTC", locale)}</span>
        </p>
      </div>

      <RoundView
        briefingId={briefing.id}
        briefingTitle={briefing.title}
        briefingDate={briefing.briefing_date}
        instructorName={briefing.instructor_name}
        rows={rows}
        editable={editable}
        locales={locales}
        sheetTexts={sheetTexts}
        labels={labels}
      />

      {hireOpen.length > 0 && (
        <Link
          href={`/compliance-management/briefings/${hireOpen[0].openBriefingId}/round`}
          className="flex min-h-11 items-center justify-center rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground"
        >
          {tFormat(locale, "briefingHireNext", { n: hireOpen.length })}
        </Link>
      )}

      {/* Приёмный инструктаж ведут из карточки сотрудника — туда и возвращаем:
          человек пришёл не из списка ведомостей, и «назад» в карточку ведомости
          увело бы его из своего дела. Адрес берём из самой записи, а не из
          параметра адресной строки: путь из пользовательского значения у нас
          разрешён только через safeNextPath, и заводить его здесь незачем. */}
      <Link
        href={
          briefing.hire_employee_id
            ? `/employees/${briefing.hire_employee_id}`
            : `/compliance-management/briefings/${briefing.id}`
        }
        className="block text-sm text-muted-foreground underline"
      >
        {t(locale, "back")}
      </Link>
    </div>
  );
}
