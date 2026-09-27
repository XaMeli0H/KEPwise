import { getSessionContext } from "@/lib/auth/session";
import { getComplaints } from "@/lib/complaints/query";
import { typeLabel, glsLabel, internalLabel } from "@/lib/complaints/labels";
import { buildWorkbook, xlsxResponse } from "@/lib/export/workbook";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { companyFileName } from "@/lib/export/file-name";
import { beginReportExport } from "@/lib/reports/export-db-server";

// Доступ — право claims или «Отчёты»: читатель и журнал выгрузки выбирает
// beginReportExport (спек досье § 4, § 9). Не записан журнал — файла нет.
export async function GET() {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });
  const start = await beginReportExport(session, { module: "claims", report: "complaints_export", details: { format: "xlsx" } });
  if (!start.ok) return start.response;

  const locale = resolveLocale(session.profile?.locale);
  // strict: сбой чтения — ошибка, а не молча неполный файл.
  const rows = await getComplaints(start.orgId, null, start.db, { strict: true });

  const headers = [
    t(locale, "repairDate"),
    t(locale, "complaintParcel"),
    t(locale, "complaintDriver"),
    t(locale, "complaintType"),
    t(locale, "complaintDesc"),
    t(locale, "complaintGls"),
    t(locale, "complaintInternal"),
    t(locale, "complaintValue"),
    t(locale, "complaintOverdue"),
  ];

  const data = rows.map((c) => [
    c.occurred_on,
    c.parcel_number,
    c.driverName,
    typeLabel(c.type, locale),
    c.description.replace(/[\r\n]+/g, " "),
    glsLabel(c.gls_status, locale),
    internalLabel(c.internal_status, locale),
    Number(c.value.toFixed(2)),
    c.overdue ? t(locale, "yes") : t(locale, "no"),
  ]);

  const buffer = await buildWorkbook({
    sheetName: t(locale, "claims"),
    headers,
    rows: data,
  });
  return xlsxResponse(buffer, companyFileName(session.organization.name, "complaints-report"));
}
