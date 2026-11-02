import { getSessionContext } from "@/lib/auth/session";
import { orgHolidays } from "@/lib/complaints/people-server";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { exportInline, keepInPdfYear, parseExportFormat, pdfYearStart } from "@/lib/export/format";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import { getWarenschadenList } from "@/lib/warenschaden/query";
import { monthOf, monthSummary } from "@/lib/warenschaden/stats";
import { driverShareHeaders, driverShareRows, warenschadenExportHeaders, warenschadenExportRow } from "@/lib/warenschaden/export-rows";

// Доступ — право claims или «Отчёты»: читатель и журнал выгрузки выбирает beginReportExport.
// Не записан журнал — файла нет. Файл «только для информации»: основанием для удержаний он не служит.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const format = parseExportFormat(params.get("format"));
  const rawMonth = params.get("month");
  const monthOk = rawMonth === null || /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth);
  const month = rawMonth;
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });
  // Кривой месяц — отказ, а не «все данные»: файл не должен выдавать себя за выборку месяца.
  if (!monthOk) return new Response("bad_month", { status: 400, headers: { "x-error-code": "bad_month" } });
  const start = await beginReportExport(session, { module: "claims", report: "warenschaden_export", details: { format, month } });
  if (!start.ok) return start.response;

  const locale = resolveLocale(session.profile?.locale);
  const timeZone = session.organization.timezone;
  // strict: сбой чтения — ошибка, а не молча неполный файл.
  const { holidays } = await orgHolidays(session);
  // Только «Отчёты» (служебный ключ): имена водителей читаем прямо, в локациях компании.
  const serviceNameOrgIds = start.reader === "service" ? await companyOrgIdsOf(session.organization) : undefined;
  const all = await getWarenschadenList(start.orgId, { strict: true, holidays, timeZone, db: start.db, serviceNameOrgIds });

  const today = todayIn(timeZone);
  const shareMonth = month ?? today.slice(0, 7);
  // Месяц — по дате поступления. Без месяца PDF — текущий год плюс незакрытое (как у жалоб),
  // Excel и CSV — за всё время.
  const since = !month && format === "pdf" ? pdfYearStart(today) : null;
  const picked = month
    ? all.filter((c) => c.received_on && monthOf(c.received_on) === month)
    : since
      ? all.filter((c) => keepInPdfYear(c.received_on, today, c.status === "expected" || c.status === "open"))
      : all;

  const summary = monthSummary(all, shareMonth);
  const names = new Map(all.flatMap((c) => (c.driver_id && c.driverName ? [[c.driver_id, c.driverName] as const] : [])));
  const info = t(locale, "uhbExportInfoOnly");
  const stillOpen = summary.stillOpenCount > 0 ? tFormat(locale, "uhbMonthStillOpen", { n: summary.stillOpenCount }) : "";
  const empty = t(locale, "exportEmpty");

  const claims = withEmptyNote(
    { sheetName: t(locale, "uhbExportTitle"), headers: warenschadenExportHeaders(locale), rows: picked.map((c) => warenschadenExportRow(c, locale, timeZone)) },
    empty,
  );
  // Первая строка листа долей — «только для информации»; месяц с поиском — следующая.
  const shareHeaders = driverShareHeaders(locale);
  const pad = (cell: string) => [cell, ...Array.from({ length: shareHeaders.length - 1 }, () => "")];
  const shareData = driverShareRows(summary, names, locale);
  const shares = {
    sheetName: t(locale, "uhbExportShares"),
    headers: shareHeaders,
    rows: [pad(`${info} (${shareMonth})`), ...(stillOpen ? [pad(stillOpen)] : []), ...(shareData.length ? shareData : [pad(empty)])],
  };
  // «Ещё в поиске» — про месяц долей; в режиме «всё время» её на листе требований нет.
  const claimsNote = [info, month ? stillOpen : ""].filter(Boolean).join(" · ");
  const sharesNote = [`${shareMonth}`, info, stillOpen].filter(Boolean).join(" · ");

  return sendSheets({
    sheets: [claims, shares],
    pdfSheets: [
      // В PDF пометка — в note над таблицей, строк-дублей в данных нет.
      { ...claims, note: since ? `${claimsNote} · ${t(locale, "pdfOpenIncluded")}` : claimsNote },
      { ...withEmptyNote({ ...shares, rows: shareData }, empty), note: sharesNote },
    ],
    format,
    inline: exportInline(params, format),
    file: {
      what: t(locale, "rptWarenschadenExport"),
      company: fileCompanyLabel(session),
      ...(month ? { label: month } : since ? { period: { from: since, to: today } } : { date: today }),
    },
    locale,
  });
}
