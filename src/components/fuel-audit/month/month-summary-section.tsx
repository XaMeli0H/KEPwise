// Асинхронная обёртка блока «Итог месяца»: решает по СТАТУСУ месяца, что показать, и читает то,
// чего нет в снимке (соседние месяцы, имена, комментарии). Стоит под <Suspense> на странице
// месяца: блок догружается, а шаги аудита видны сразу.
//
//   • закрыт + снимок          → блок;
//   • закрыт без снимка        → строка «итог не собрался» (кнопку «Собрать итог» даёт Task 8);
//   • открыт снова (был закрыт) → «итог появится, когда месяц снова закроют», даже если в журнале
//     последнее закрытие несёт снимок: правда месяца — его статус;
//   • остальные статусы        → ничего.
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
import { MonthSummary, SummaryNote } from "./month-summary";

export async function MonthSummarySection({
  session, view, locale, tz, canEdit, findingsStep, findings,
}: {
  session: OrgSessionContext;
  view: MonthView;
  locale: Locale;
  tz: string;
  /** Право «изменять» топливо: от него зависит, что сказать при закрытии без итога. */
  canEdit: boolean;
  /** Номер шага «Находки» на экране: ссылка из блока человека. */
  findingsStep: number;
  /** Находки месяца, уже прочитанные страницей: второй раз не читаем. */
  findings: readonly FindingRow[];
}) {
  const state = snapshotState(view.input.events);
  const kind = summarySectionKind(view.status, state);

  if (kind === "none") return null;
  if (kind === "reopened") return <SummaryNote>{t(locale, "fuelSumReopened")}</SummaryNote>;
  if (kind === "missing" || state.state !== "snapshot") {
    // Кнопка «Собрать итог» — задача 8; тем, кто может изменять, она встанет здесь.
    return <SummaryNote>{canEdit ? t(locale, "fuelSumMissing") : `${t(locale, "fuelSumMissing")}. ${t(locale, "fuelSumMissingViewer")}`}</SummaryNote>;
  }

  const { event } = state;
  const names = await actorNames(session.organization.id, event.actor_id ? [event.actor_id] : []);
  const model = await loadSummaryScreen(
    session,
    view,
    {
      summary: state.summary,
      stamp: {
        note: event.reason ?? "",
        signedBy: eventActorName(event, names),
        signedAt: event.created_at,
        collected: isCollectedClose({ kind: "closed", details: event.details }),
      },
    },
    findings,
  );
  return <MonthSummary model={model} locale={locale} tz={tz} findingsStep={findingsStep} />;
}
