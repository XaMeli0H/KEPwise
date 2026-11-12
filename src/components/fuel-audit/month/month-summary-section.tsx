// Асинхронная обёртка блока «Итог месяца»: решает по СТАТУСУ месяца, что показать, и читает то,
// чего нет в снимке (соседние месяцы, имена, комментарии). Стоит под <Suspense> на странице
// месяца: блок догружается, а шаги аудита видны сразу.
//
//   • закрыт + снимок          → блок;
//   • закрыт без снимка        → строка «итог не собрался» + кнопка «Собрать итог» тем, кто изменяет;
//   • открыт снова (был закрыт) → «итог появится, когда месяц снова закроют», даже если в журнале
//     последнее закрытие несёт снимок: правда месяца — его статус;
//   • остальные статусы        → ничего.
//
// Сбой чтения блока страницу месяца не роняет: вместо блока — одна строка «итог сейчас не
// показать», а шаги, журнал и «Открыть снова» ниже работают как обычно.
//
// ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО (страница месяца).
import type { OrgSessionContext } from "@/lib/auth/session";
import { isCollectedClose, eventActorName } from "@/lib/fuel-audit/month";
import type { FindingRow } from "@/lib/fuel-audit/findings-query";
import { actorNames, type MonthView } from "@/lib/fuel-audit/month-server";
import { snapshotState } from "@/lib/fuel-audit/month-summary";
import { loadSummaryScreen } from "@/lib/fuel-audit/month-summary-server";
import { t, type Locale } from "@/lib/i18n/messages";
import { summarySectionKind } from "@/lib/fuel-audit/month-summary-screen";
import { MonthSummary, SummaryNote, type Steps } from "./month-summary";
import { SummaryNoteAction } from "./summary-note-action";
import { SummaryMailResend } from "./summary-mail-resend";

export async function MonthSummarySection({
  session, view, locale, tz, canEdit, canResendMail = false, steps, findings,
}: {
  session: OrgSessionContext;
  view: MonthView;
  locale: Locale;
  tz: string;
  /** Право «изменять» топливо: от него зависит, что сказать при закрытии без итога. */
  canEdit: boolean;
  /** «Отправить письмо ещё раз»: право изменять топливо и не демо (страница решает; повторно — сервер). */
  canResendMail?: boolean;
  /** Номера шагов «Привязка» и «Находки» на экране: ссылки из блока человека. */
  steps: Steps;
  /** Находки месяца, уже прочитанные страницей: второй раз не читаем. */
  findings: readonly FindingRow[];
}) {
  const state = snapshotState(view.input.events);
  const kind = summarySectionKind(view.status, state);

  if (kind === "none") return null;
  if (kind === "reopened") return <SummaryNote>{t(locale, "fuelSumReopened")}</SummaryNote>;
  if (kind === "missing" || state.state !== "snapshot") {
    // Собрать итог может тот, кто изменяет топливо; остальным — только строка, без кнопки.
    if (!canEdit) return <SummaryNote>{`${t(locale, "fuelSumMissing")}. ${t(locale, "fuelSumMissingViewer")}`}</SummaryNote>;
    return (
      <div className="space-y-2">
        <SummaryNote>{t(locale, "fuelSumMissing")}</SummaryNote>
        <SummaryNoteAction mode="collect" month={view.month} label={t(locale, "fuelSumCollect")} submitLabel={t(locale, "fuelSumCollect")} />
      </div>
    );
  }

  const { event } = state;
  let model;
  try {
    // Одна волна: имя закрывшего и модель блока друг от друга не зависят; подпись ставим после.
    const [names, loaded] = await Promise.all([
      actorNames(session.organization.id, event.actor_id ? [event.actor_id] : []),
      loadSummaryScreen(
        session,
        view,
        {
          summary: state.summary,
          stamp: {
            note: event.reason ?? "",
            signedBy: null,
            signedAt: event.created_at,
            collected: isCollectedClose({ kind: "closed", details: event.details }),
          },
        },
        findings,
      ),
    ]);
    model = { ...loaded, signedBy: eventActorName(event, names) };
  } catch (e) {
    console.error("[fuel-month] summary block:", view.month, e instanceof Error ? e.message : e);
    return <SummaryNote>{t(locale, "fuelSumLoadFailed")}</SummaryNote>;
  }
  const block = <MonthSummary model={model} locale={locale} tz={tz} steps={steps} />;
  if (!canResendMail) return block;
  return (
    <>
      {block}
      <div className="mt-3">
        <SummaryMailResend month={view.month} />
      </div>
    </>
  );
}
