// GET /api/reports/worktime?month=YYYY-MM[&employee=<uuid>] — xlsx «Рабочего времени»:
//   • без employee — месяц: листы «Übersicht» (человек × день) и «Tage» (день за днём);
//   • с employee   — журнал изменений сотрудника за месяц для Zoll (лист «Journal»).
// Заголовки по-немецки при любой локали (файл уходит бухгалтерии и проверяющим).
//
// Доступ — право «Рабочее время» (beginReportExport: module "worktime"); журнал
// выгрузки пишет он же, нет журнала — нет файла. Данные читаются ДО журнала: отказ
// чтения (чужой сотрудник → 404) не оставляет в журнале выгрузку без файла. «Выгружен» (exported_at) ставит НЕ
// маршрут, а кнопка «Выгрузить» через markMonthExported — «Скачать» (только просмотр)
// файл отдаёт без пометки.
//
// Чтение — НЕ клиентом выгрузки (`start.db`): по праву только «Отчёты» он сервисный и
// обходит RLS, а worktime_month / worktime_employee_month опираются на verified_uid()
// и сами проверяют право и маску (платформенный админ получает K → X, без денег).
// Поэтому данные читают loadWorktimeMonth / loadWorktimeEmployee клиентом самого
// человека; `start` нужен ради гарда и журнала. Читатель «service» (одно право
// «Отчёты», без права модуля) файла не получает — отказ раньше журнала.
import { getSessionContext, type OrgSessionContext } from "@/lib/auth/session";
import { chooseExportReader, isObserverWithoutSupport } from "@/lib/auth/report-access";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { ActionError } from "@/lib/actions/action-error";
import { buildWorkbook, xlsxResponse } from "@/lib/export/workbook";
import { exportFileName, fileCompanyLabel } from "@/lib/export/file-name";
import { intlLocale, todayIn } from "@/lib/i18n/datetime";
import { resolveMonth } from "@/lib/fleet-usage/calendar";
import { loadWorktimeEmployee, loadWorktimeMonth } from "@/lib/worktime/load-server";
import { buildJournalSheet, buildWorktimeSheets } from "@/lib/worktime/sheet";

export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status: number, code: string): Response {
  return new Response(code, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "x-error-code": code, "cache-control": "no-store" },
  });
}

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });

  const params = new URL(request.url).searchParams;
  const today = todayIn(session.organization.timezone);
  const month = resolveMonth(params.get("month"), today);
  const employeeId = params.get("employee");

  // Всё, что отказывает, — ДО beginReportExport: он пишет журнал выгрузки и статистику, а
  // отказ не должен оставлять там след «выгрузили». Читатель «service» (одно право «Отчёты»)
  // файла не получает: функция базы ему всё равно откажет. Наблюдатель без сессии поддержки
  // даёт "forbidden" — его причину (rptSupportOnly) называет сам beginReportExport, поэтому
  // он идёт дальше, а не режется здесь.
  if (employeeId !== null && !UUID_RE.test(employeeId)) return fail(400, "errWorktimeBadInput");
  if (!isObserverWithoutSupport(session) && chooseExportReader(session, "worktime") !== "user") {
    return new Response("Forbidden", { status: 403 });
  }

  // Сначала данные, потом журнал (M3 финального ревью): чужой или несуществующий
  // сотрудник отвечает 404 из loadWorktimeEmployee, и след «выгрузил журнал сотрудника X»
  // без файла в журнале выгрузок не остаётся. Читает функция базы клиентом человека —
  // без права модуля она откажет сама; файл не собирается и не уходит до журнала.
  let loaded:
    | { kind: "employee"; view: Awaited<ReturnType<typeof loadWorktimeEmployee>> }
    | { kind: "month"; view: Awaited<ReturnType<typeof loadWorktimeMonth>> };
  try {
    loaded = employeeId
      ? { kind: "employee", view: await loadWorktimeEmployee(session as OrgSessionContext, employeeId, month) }
      : { kind: "month", view: await loadWorktimeMonth(session as OrgSessionContext, month) };
  } catch (e) {
    return loadFailure(e);
  }

  const start = await beginReportExport(session, {
    module: "worktime",
    report: employeeId ? "worktime_journal_export" : "worktime_export",
    details: { month, ...(employeeId ? { employee: employeeId } : {}) },
  });
  if (!start.ok) return start.response;

  const monthLabel = new Intl.DateTimeFormat(intlLocale("de"), { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
  const company = fileCompanyLabel(session);

  try {
    if (loaded.kind === "employee") {
      const { view } = loaded;
      const sheet = buildJournalSheet(view.journal, { timezone: session.organization.timezone });
      const buffer = await buildWorkbook({ sheetName: "Journal", headers: sheet.headers, rows: sheet.rows });
      const name = exportFileName({
        what: "Arbeitszeit-Journal",
        subject: view.row.name,
        company,
        label: monthLabel,
        ext: "xlsx",
      });
      return xlsxResponse(buffer, name);
    }

    const { overview, days } = buildWorktimeSheets(loaded.view);
    const buffer = await buildWorkbook({
      sheets: [
        { sheetName: "Übersicht", ...overview },
        { sheetName: "Tage", ...days },
      ],
    });
    return xlsxResponse(buffer, exportFileName({ what: "Arbeitszeit", company, label: monthLabel, ext: "xlsx" }));
  } catch (e) {
    console.error("[worktime-export]", e);
    return fail(500, "dlErrBuild");
  }
}

/** Отказ чтения — до журнала выгрузки: известные коды словами, прочее — 500. */
function loadFailure(e: unknown): Response {
  if (e instanceof ActionError) {
    if (e.digest === "errRecordGone") return fail(404, e.digest);
    if (e.digest === "errNoRightsHere") return fail(403, e.digest);
    if (e.digest === "errWorktimeBadInput") return fail(400, e.digest);
  }
  console.error("[worktime-export]", e);
  return fail(500, "dlErrBuild");
}
