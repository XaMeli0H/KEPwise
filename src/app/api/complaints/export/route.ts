import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { getComplaints } from "@/lib/complaints/query";
import { typeLabel, glsLabel, internalLabel } from "@/lib/complaints/labels";
import { buildWorkbook, xlsxResponse } from "@/lib/export/workbook";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { companyFileName } from "@/lib/export/file-name";

export async function GET() {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "claims"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const locale = resolveLocale(session.profile?.locale);
  const rows = await getComplaints(session.organization.id);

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
