// GET /api/reports/fleet-usage?month=YYYY-MM&format=xlsx|pdf&locale=de — лист
// «Использование машин» (Fahrzeugeinsatz) за месяц, как бумажный протокол клиента:
// Nr · Kennzeichen · дни · Total E/W/S, внизу «Total», шапка «Dezember 2025 –
// 19 Werktage», примечания под таблицей. PDF — альбомный A4.
//
// Доступ — право «Автопарк» или «Отчёты»: гард, читатель и журнал выгрузки решает
// beginReportExport (module "fleet", report "fleet_usage_export"); нет журнала —
// нет файла. Данные — тот же расчёт, что у экрана /fleet/usage (loadUsage).
import ExcelJS from "exceljs";
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { LOCALES, resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatNumber, intlLocale, todayIn } from "@/lib/i18n/datetime";
import { parseExportFormat } from "@/lib/export/format";
import { exportFileName, fileCompanyLabel } from "@/lib/export/file-name";
import { xlsxResponse } from "@/lib/export/workbook";
import { sendSheets } from "@/lib/export/send";
import { resolveMonth } from "@/lib/fleet-usage/calendar";
import { loadUsage } from "@/lib/fleet-usage/load-server";
import { buildUsageSheet, usageEmptyNote, usageNotes } from "@/lib/fleet-usage/sheet";

export const maxDuration = 60;

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });

  const params = new URL(request.url).searchParams;
  const today = todayIn(session.organization.timezone);
  const month = resolveMonth(params.get("month"), today);
  const format = parseExportFormat(params.get("format"));
  const loc = params.get("locale");
  const locale: Locale = (LOCALES as string[]).includes(loc ?? "") ? (loc as Locale) : resolveLocale(session.profile?.locale);

  const start = await beginReportExport(session, {
    module: "fleet",
    report: "fleet_usage_export",
    details: { format, month, documentLocale: locale },
  });
  if (!start.ok) return start.response;

  const data = await loadUsage(session, month);
  const monthLabel = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
  const title = tFormat(locale, "fuWorkdays", { month: monthLabel, n: data.workdays });
  const say = (n: { key: string; params?: Record<string, string> }) => (n.params ? tFormat(locale, n.key, n.params) : t(locale, n.key));
  const empty = !data.grid.rows.length;
  const notes = usageNotes({
    ...data,
    anyPlanE: data.grid.anyPlanE,
    anyFromCreated: data.grid.anyFromCreated,
    todayInMonth: data.calendar.some((d) => d.day === data.today && d.kind === "work"),
    empty,
  }).map(say);
  // «Stand» — последний посчитанный день (вчера): сегодняшний ещё идёт (решение владельца 03.10).
  const sd = data.standDay;
  if (sd) notes.unshift(tFormat(locale, "fuStand", { date: `${sd.slice(8, 10)}.${sd.slice(5, 7)}.${sd.slice(0, 4)}` }));
  notes.unshift(t(locale, "fuLegend"));
  const emptyText = say(usageEmptyNote(data.hiddenFromCreated));
  const sheet = buildUsageSheet({
    calendar: data.calendar,
    grid: data.grid,
    title,
    totalLabel: "Total",
    plateLabel: t(locale, "plateNumber"),
    notes,
  });
  const what = t(locale, "fuTitle");
  const company = fileCompanyLabel(session);

  if (format !== "xlsx") {
    // PDF (и CSV) — общим выходом: числа долей строкой в языке документа.
    const rows = sheet.rows.map((r) =>
      r.map((c, i) => (typeof c === "number" && i >= sheet.shareCol ? formatNumber(c, locale, 2) : c)),
    );
    if (empty) rows.unshift([null, emptyText]);
    return sendSheets({
      sheets: [{ sheetName: monthLabel, headers: sheet.headers, rows: [...rows, ...notes.map((n) => [null, n])] }],
      pdfSheets: [{ sheetName: monthLabel, headers: sheet.headers, rows, note: [title, ...notes].join("\n") }],
      format,
      file: { what, company, label: monthLabel },
      locale,
    });
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = "KEPwise";
  const ws = wb.addWorksheet(monthLabel.slice(0, 31));
  ws.addRow([`${what} · ${company}`]).font = { bold: true, size: 12 };
  ws.addRow([title]).font = { bold: true };
  const head = ws.addRow(sheet.headers);
  head.font = { bold: true };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
  if (empty) ws.addRow([null, emptyText]).font = { italic: true };
  sheet.rows.forEach((r, i) => {
    const row = ws.addRow(r.map((c) => c ?? ""));
    if (i === sheet.totalRow) row.font = { bold: true };
    for (let c = sheet.shareCol; c < sheet.headers.length; c++) row.getCell(c + 1).numFmt = "0.00";
  });
  const headRow = head.number;
  const lastRow = ws.rowCount;
  for (const col of sheet.offColumns) {
    for (let r = headRow; r <= lastRow; r++) {
      ws.getCell(r, col + 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
    }
  }
  ws.addRow([]);
  for (const n of notes) ws.addRow([n]).font = { italic: true, size: 9 };
  ws.columns.forEach((col, i) => {
    col.width = i === 0 ? 5 : i === 1 ? 14 : i >= sheet.shareCol ? 9 : 6.5;
    if (i >= 2) col.alignment = { horizontal: "center" };
  });
  ws.views = [{ state: "frozen", xSplit: 2, ySplit: headRow }];
  const name = exportFileName({ what, company, label: monthLabel, ext: "xlsx" });
  return xlsxResponse(await wb.xlsx.writeBuffer(), name);
}
