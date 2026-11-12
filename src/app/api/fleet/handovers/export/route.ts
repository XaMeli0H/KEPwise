// «История передач машин» за период — Excel или PDF (12.11, просьба аудитора топлива:
// «скачать PDF и распечатать… чтобы это было структурно»). Спек:
// docs/superpowers/specs/2026-11-12-fleet-handovers-export-design.md.
//
// Право — ровно то же, что у экрана /fleet/handovers: «Автопарк» хотя бы на просмотр.
// Человек только с правом «Отчёты» файл не получает: экрана он не видит, строки в «Отчётах»
// нет. Читаем всегда от имени самого человека (RLS); если beginReportExport выбрал сервисный
// ключ — отказ, акты с подписями им не читаем.
// «Все локации» (выбор пункта без головной): файл по одной локации, а не по случайной
// активной — отказ с текстом «выбери локацию». Журнал не прочитался целиком — файла нет.
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { isPickScope } from "@/lib/auth/scope";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { parseExportFormat } from "@/lib/export/format";
import { resolveLocale, LOCALES, t, tFormat } from "@/lib/i18n/messages";
import { dateIn, formatDate, formatNumber, formatTime, formatDateTime, todayIn } from "@/lib/i18n/datetime";
import { parseHandoverPeriod } from "@/lib/cards/handover-period";
import { loadVehicleHandoverJournal } from "@/lib/fleet/handover-journal-server";
import { buildHandoverExport, PDF_ROW_LIMIT } from "@/lib/fleet/handover-export";
import type { PdfSheet } from "@/lib/export/pdf-table";

export const maxDuration = 60;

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
  // Как на экране: без права на автопарк файла нет.
  if (!hasModuleAccess(session, "fleet")) return refuse(403, "dlErrNoRight");
  // Общий режим «Все локации»: вкладка могла устареть — файл по случайной активной локации
  // не отдаём.
  if (isPickScope(session)) return refuse(409, "vhExpPickLocation");

  const params = new URL(request.url).searchParams;
  const tz = session.organization.timezone;
  const period = parseHandoverPeriod({ p: params.get("p"), from: params.get("from"), to: params.get("to") }, todayIn(tz));
  const requested = params.get("locale");
  const locale = (LOCALES as string[]).includes(requested ?? "")
    ? resolveLocale(requested)
    : resolveLocale(session.profile?.locale);
  // Только pdf и xlsx: любой другой формат (csv) — Excel; CSV у этого файла нет.
  const format = parseExportFormat(params.get("format")) === "pdf" ? "pdf" : "xlsx";

  const start = await beginReportExport(session, {
    module: "fleet",
    report: "fleet_handovers_export",
    details: { format, from: period.from, to: period.to, documentLocale: locale },
  });
  if (!start.ok) return start.response;
  // Акты с подписями читает только сам человек (RLS), сервисным ключом — никогда.
  if (start.reader !== "user") return refuse(403, "dlErrNoRight");

  const orgId = start.orgId;
  const data = await loadVehicleHandoverJournal({
    orgId,
    orgIds: [...new Set([orgId, ...session.depots.map((d) => d.id)])],
    period,
    tz,
    withStart: true,
  });
  // Журнал прочитан не целиком — файл, выглядящий полным, хуже отказа.
  if (!data || data.incomplete) return refuse(500, "vhExpBuildFailed");
  // Число строк известно только после чтения, поэтому отказ идёт после beginReportExport
  // (запись в журнал выгрузок остаётся) — тот же порядок, что у выгрузки передач карт.
  if (format === "pdf" && data.events.length > PDF_ROW_LIMIT) return refuse(413, "vhExpTooMany");

  const file = buildHandoverExport(
    {
      events: data.events,
      vehicles: data.vehicles,
      archived: data.archived,
      employees: data.employees,
      authors: data.authors,
      odometerFixes: data.odometerFixes,
      starts: data.starts,
      idle: data.idle,
    },
    {
      t: (key) => t(locale, key),
      tf: (key, params) => tFormat(locale, key, params),
      // Календарная дата — полдень UTC, иначе пояс сдвинет её на сутки.
      day: (iso) => formatDate(`${iso}T12:00:00Z`, "UTC", locale),
      time: (iso) => formatTime(iso, tz, locale),
      dayOf: (iso) => dateIn(iso, tz),
      km: (n) => formatNumber(n, locale),
      dateTime: (iso) => formatDateTime(iso, tz, locale),
      generatedAt: new Date().toISOString(),
    },
  );

  const sheetName = t(locale, "vhHoTitle");
  const emptyNote = t(locale, "vhHoEmpty");
  const tail = (text: string, width: number) => [text, ...Array.from({ length: width - 1 }, () => null)];
  const main = withEmptyNote({ sheetName, headers: file.excelHeaders, rows: file.excelRows }, emptyNote);
  // Имя первого листа PDF читается под заголовком документа («Передачи за период»); его
  // печатают, только когда листов два.
  const pdfName = file.handoversSheetName;
  const pdfSheet: PdfSheet = file.empty
    ? { sheetName: pdfName, headers: file.headers, rows: [tail(emptyNote, file.headers.length)], note: file.notes.join("\n") }
    : { sheetName: pdfName, headers: file.headers, rows: [], groups: file.groups, note: file.notes.join("\n") };
  // Машины без передач — списком в конце: второй лист PDF и третий лист Excel.
  const idleSheet = file.idleRows.length ? { sheetName: file.idleSheetName, headers: file.idleHeaders, rows: file.idleRows } : null;

  return sendSheets({
    sheets: [
      {
        ...main,
        // Итог, пояснение и «Stand» — подвал листа: через пустую строку, объединены по колонкам.
        footer: file.notes,
        dateColumns: file.dateColumns,
      },
      ...(file.empty ? [] : [{ sheetName: file.startSheetName, headers: file.startHeaders, rows: file.startRows }]),
      ...(idleSheet ? [idleSheet] : []),
    ],
    pdfSheets: [pdfSheet, ...(idleSheet ? [idleSheet] : [])],
    format,
    file: { what: t(locale, "vhHoTitle"), company: fileCompanyLabel(session), period },
    locale,
  });
}
