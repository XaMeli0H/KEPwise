// GET /api/reports/worktime?month=YYYY-MM[&employee=<uuid>] — xlsx «Рабочего времени»:
//   • без employee — месяц: листы «Übersicht» (человек × день) и «Tage» (день за днём);
//   • с employee   — журнал изменений сотрудника за месяц для Zoll (лист «Journal»).
// Заголовки по-немецки при любой локали (файл уходит бухгалтерии и проверяющим).
//
// Доступ — право «Рабочее время» (beginReportExport: module "worktime"); журнал
// выгрузки пишет он же, нет журнала — нет файла. «Выгружен» (exported_at) ставит НЕ
// маршрут, а кнопка «Выгрузить» через markMonthExported — «Скачать» (только просмотр)
// файл отдаёт без пометки.
//
// Чтение — НЕ клиентом выгрузки (`start.db`): по праву только «Отчёты» он сервисный и
// обходит RLS, а worktime_month / worktime_employee_month опираются на verified_uid()
// и сами проверяют право и маску (платформенный админ получает K → X, без денег).
// Поэтому данные читают loadWorktimeMonth / loadWorktimeEmployee клиентом самого
// человека; `start` нужен ради гарда и журнала. Читатель «service» (одно право
// «Отчёты», без права модуля) файла не получает: функция базы ему всё равно откажет.
import { getSessionContext, type OrgSessionContext } from "@/lib/auth/session";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { ActionError } from "@/lib/actions/action-error";
import { buildWorkbook, xlsxResponse } from "@/lib/export/workbook";
import { exportFileName, fileCompanyLabel } from "@/lib/export/file-name";
import { intlLocale, todayIn } from "@/lib/i18n/datetime";
import { resolveMonth } from "@/lib/fleet-usage/calendar";
import { loadWorktimeEmployee, loadWorktimeMonth } from "@/lib/worktime/load-server";
import { buildJournalSheet, buildWorktimeSheets } from "@/lib/worktime/sheet";

export const maxDuration = 60;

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

  const start = await beginReportExport(session, {
    module: "worktime",
    report: employeeId ? "worktime_journal_export" : "worktime_export",
    details: { month, ...(employeeId ? { employee: employeeId } : {}) },
  });
  if (!start.ok) return start.response;
  if (start.reader !== "user") return new Response("Forbidden", { status: 403 });

  const monthLabel = new Intl.DateTimeFormat(intlLocale("de"), { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
  const company = fileCompanyLabel(session);

  try {
    if (employeeId) {
      const view = await loadWorktimeEmployee(session as OrgSessionContext, employeeId, month);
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

    const view = await loadWorktimeMonth(session as OrgSessionContext, month);
    const { overview, days } = buildWorktimeSheets(view);
    const buffer = await buildWorkbook({
      sheets: [
        { sheetName: "Übersicht", ...overview },
        { sheetName: "Tage", ...days },
      ],
    });
    return xlsxResponse(buffer, exportFileName({ what: "Arbeitszeit", company, label: monthLabel, ext: "xlsx" }));
  } catch (e) {
    if (e instanceof ActionError) {
      if (e.digest === "errRecordGone") return fail(404, e.digest);
      if (e.digest === "errNoRightsHere") return fail(403, e.digest);
      if (e.digest === "errWorktimeBadInput") return fail(400, e.digest);
    }
    console.error("[worktime-export]", e);
    return fail(500, "dlErrBuild");
  }
}
