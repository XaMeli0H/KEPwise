// «Скачать PDF» на экране закрытого месяца аудита топлива (12.11, владелец: «отсутствует кнопка
// „Скачать PDF“, которая должна быть в закрытом отчёте»). Спек:
// docs/superpowers/specs/2026-11-12-fuel-summary-pdf-download-design.md.
//
// Тот же полный PDF, что уходит владельцам письмом (итог, замечания и решения, журнал месяца),
// от того же закрытия, что показывает экран. Отличия от письма: язык — человека, а не первого
// получателя; решения и срок возражения — на момент скачивания (`asOf`), файл говорит это сам;
// без срока ожидания полного отчёта и без запасного короткого PDF: файл либо полный, либо отказ.
//
// Порядок проверок важен: право «Топливо» и «у месяца есть итог» — ДО записи в журнал выгрузок
// (человек с одним правом «Отчёты» не должен оставить след «выгрузил итог», которого не было).
// Наблюдатель провайдера без сессии поддержки получает отказ до любого чтения: смотреть экран ему
// можно, выносить файлом — нет (то же правило, что у `beginReportExport`). Сбой сборки журнал не
// откатывает.
//
// Кто что читает — как у экрана месяца: заправки, находки и журнал — сам человек под RLS;
// служебным ключом — только вид месяца (`loadMonthViews`), имена подписавших (`actorNames`) и
// справочник людей компании (`companyScope`), все три строго ПОСЛЕ гарда права и по организациям
// из сессии. Вторая проверка после журнала — «файл собирает клиент человека, не служебный».
// «Все локации»: топливо общее на фирму, файл один и тот же из любой локации.
import { getSessionContext } from "@/lib/auth/session";
import { isObserverWithoutSupport } from "@/lib/auth/report-access";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { contentDisposition } from "@/lib/export/file-name";
import { LOCALES, resolveLocale } from "@/lib/i18n/messages";
import { canReadFuel } from "@/lib/fuel-audit/finding-details-server";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import { eventActorName, isCollectedClose } from "@/lib/fuel-audit/month";
import { monthDate, parseMonthKey } from "@/lib/fuel-audit/month-actions";
import { monthLabel } from "@/lib/fuel-audit/month-label";
import { actorNames, loadMonthViews, type MonthView } from "@/lib/fuel-audit/month-server";
import { snapshotState } from "@/lib/fuel-audit/month-summary";
import { renderMonthSummaryPdf, summaryPdfFileName } from "@/lib/fuel-audit/month-summary-pdf";
import { buildSummaryReport } from "@/lib/fuel-audit/month-summary-report";
import { loadSummaryReportInput } from "@/lib/fuel-audit/month-summary-report-server";
import { summarySectionKind } from "@/lib/fuel-audit/month-summary-screen";
import { loadSummaryScreen } from "@/lib/fuel-audit/month-summary-server";
import { getFindings } from "@/lib/fuel-audit/findings-query";
import { resolvePeriod } from "@/lib/fuel-audit/period";
import { pdfResponse } from "@/lib/export/pdf-table";

export const maxDuration = 60;

const LOG = "[fuel-month] summary pdf download:";

/** Отказ с кодом словаря: `DownloadLink` показывает его текстом на языке человека. */
function refuse(status: number, code: string): Response {
  return new Response(code, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "x-error-code": code, "cache-control": "no-store" },
  });
}

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });
  // Как у экрана месяца: право «Топливо» (или админ). Журнал выгрузок ещё не тронут.
  if (!canReadFuel(session)) return refuse(403, "dlErrNoRight");
  // Наблюдатель без сессии поддержки: отказ с причиной ДО чтения месяца (сам отказ повторит и
  // `beginReportExport`, но к тому времени месяц был бы уже прочитан служебным ключом).
  if (isObserverWithoutSupport(session)) return refuse(403, "rptSupportOnly");

  const params = new URL(request.url).searchParams;
  const month = parseMonthKey(params.get("month"));
  if (!month) return refuse(404, "notFound");
  const requested = params.get("locale");
  const locale = (LOCALES as string[]).includes(requested ?? "")
    ? resolveLocale(requested)
    : resolveLocale(session.profile?.locale);

  // Месяц читается так же, как страницей месяца (единый загрузчик, служебный ключ — после гарда).
  // Вид есть у любого разобранного месяца, в том числе раньше начала аудита и ещё не начавшегося:
  // у них нет итога, и ответ им — 409 ниже. 404 — только если загрузчик вида не вернул.
  let view: MonthView | undefined;
  try {
    view = (await loadMonthViews(session.organization.id, session.organization.timezone, [month]))[0];
  } catch (e) {
    console.error(LOG, month, e instanceof Error ? e.message : e);
    return refuse(500, "dlErrBuild");
  }
  if (!view) return refuse(404, "notFound");
  // Есть ли итог прямо сейчас — тем же правилом, что решает экран («блок» итога). Вторая половина
  // условия по смыслу лишняя («блок» бывает только со снимком) и нужна, чтобы TypeScript сузил
  // `state` до снимка: ниже берутся его `event` и `summary`.
  const state = snapshotState(view.input.events);
  if (summarySectionKind(view.status, state) !== "block" || state.state !== "snapshot") return refuse(409, "fuelSumPdfNone");

  const start = await beginReportExport(session, {
    module: "fuel",
    report: "fuel_month_summary_pdf",
    allScope: true,
    // В файле имена людей с решениями «нарушение»: признак «с именами» остаётся в журнале.
    details: { format: "pdf", month, documentLocale: locale, names: true },
  });
  if (!start.ok) return start.response;
  // Файл собирает клиент самого человека. После гарда права сюда попадает только "user";
  // проверка — страховка на случай, если правила выбора читателя когда-нибудь разойдутся с гардом.
  if (start.reader !== "user") return refuse(403, "dlErrNoRight");

  try {
    const { event } = state;
    // Те же функции и то же закрытие, что у блока на экране; находки читаются один раз.
    const findings = await getFindings(fuelOrgId(session), resolvePeriod("month", monthDate(month)));
    const [names, model, reportInput] = await Promise.all([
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
      loadSummaryReportInput(session, view, findings),
    ]);
    const report = buildSummaryReport({ ...reportInput, people: [...model.people.shown, ...model.people.hidden] });
    const pdf = await renderMonthSummaryPdf({
      locale,
      timezone: session.organization.timezone,
      // Название головной компании: топливо общее на фирму, как и подпись в других файлах топлива.
      companyName: session.company?.name ?? session.organization.name,
      monthLabel: monthLabel(month, locale),
      model: { ...model, signedBy: eventActorName(event, names) },
      report,
      // Решения и срок возражения — на момент скачивания; подпись закрытия остаётся из события.
      asOf: new Date().toISOString(),
    });
    if (pdf.length === 0) throw new Error("empty pdf");
    return pdfResponse(pdf, contentDisposition(summaryPdfFileName(month)));
  } catch (e) {
    console.error(LOG, month, e instanceof Error ? e.message : e);
    return refuse(500, "dlErrBuild");
  }
}
