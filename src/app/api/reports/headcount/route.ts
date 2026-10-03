// «Численность по месяцам» (Personalbestand) в Excel или PDF — спек 03.10, раздел A.
//
// Доступ — право «Кадры» (хватает просмотра) или «Отчёты»; гард и журнал выгрузки —
// beginReportExport. Область: из головной компании — вся фирма, из депо — только депо
// (решение после прогулки, п. 1). Наружу уходят только числа по месяцам.
//
// Параметры: from, to — годы (не больше 15 лет за раз, не дальше текущего), format —
// xlsx | pdf, locale — язык документа (отдельно от языка интерфейса, решение 54).
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { sendSheets } from "@/lib/export/send";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { parseExportFormat } from "@/lib/export/format";
import { LOCALES, resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { buildHeadcount, parseHeadcountYears } from "@/lib/reports/headcount/model";
import { headcountPdfSheet, headcountSheet } from "@/lib/reports/headcount/sheet";
import { loadHeadcountEmployees } from "@/lib/reports/headcount/load-server";

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });

  const tz = session.organization.timezone;
  const today = todayIn(tz);
  const params = new URL(request.url).searchParams;
  const { from, to } = parseHeadcountYears(params.get("from"), params.get("to"), today);
  const format = parseExportFormat(params.get("format"));
  const rawLocale = params.get("locale");
  const locale: Locale = (LOCALES as string[]).includes(rawLocale ?? "")
    ? (rawLocale as Locale)
    : resolveLocale(session.profile?.locale);

  const start = await beginReportExport(session, {
    module: "hr",
    report: "headcount_export",
    details: { format, from, to, documentLocale: locale },
  });
  if (!start.ok) return start.response;

  const { employees, depot } = await loadHeadcountEmployees(start.orgId, tz);
  const report = buildHeadcount(employees, from, to, today);

  const labels = {
    t: (key: string) => t(locale, key),
    tf: (key: string, vars: Record<string, string | number>) => tFormat(locale, key, vars),
    locale,
  };
  const opts = { depot, sheetName: t(locale, "rptHeadcountExport") };

  return sendSheets({
    sheets: [headcountSheet(report, labels, opts)],
    pdfSheets: [headcountPdfSheet(report, labels, opts)],
    format,
    // «Personalbestand – Фирма – 2023–2026»: период — годами, как на листе.
    file: { what: t(locale, "rptHeadcountExport"), company: fileCompanyLabel(session), label: from === to ? String(from) : `${from}–${to}` },
    locale,
  });
}
