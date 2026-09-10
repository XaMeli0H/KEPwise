import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { getRepairs } from "@/lib/maintenance/query";
import { severityLabel, statusLabel } from "@/lib/maintenance/labels";
import { buildWorkbook, xlsxResponse } from "@/lib/export/workbook";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { companyFileName } from "@/lib/export/file-name";

export async function GET() {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "maintenance"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const locale = resolveLocale(session.profile?.locale);
  const repairs = await getRepairs(session.organization.id);

  const headers = [
    t(locale, "repairVehicle"),
    t(locale, "repairDate"),
    t(locale, "repairDefect"),
    t(locale, "repairSeverity"),
    t(locale, "repairExternal"),
    t(locale, "repairServiceName"),
    t(locale, "repairWarranty"),
    t(locale, "repairStatus"),
    t(locale, "repairLabor"),
    t(locale, "repairParts"),
    t(locale, "repairTotalLabel"),
    t(locale, "repairInvoice"),
  ];

  const data = repairs.map((r) => [
    r.fleetNumber,
    r.occurred_on,
    r.description.replace(/[\r\n]+/g, " "),
    severityLabel(r.severity, locale),
    r.is_external ? t(locale, "yes") : t(locale, "no"),
    r.service_name,
    r.under_warranty ? t(locale, "yes") : t(locale, "no"),
    statusLabel(r.status, locale),
    Number(r.labor_cost.toFixed(2)),
    Number(r.partsCost.toFixed(2)),
    Number(r.total.toFixed(2)),
    r.invoice_number,
  ]);

  const buffer = await buildWorkbook({
    sheetName: t(locale, "maintenance"),
    headers,
    rows: data,
  });
  return xlsxResponse(buffer, companyFileName(session.organization.name, "maintenance-report"));
}
