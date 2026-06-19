import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { getFuelReport } from "@/lib/fuel/query";
import { buildWorkbook, xlsxResponse } from "@/lib/export/workbook";
import { t, resolveLocale } from "@/lib/i18n/messages";

export async function GET() {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "fuel"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const locale = resolveLocale(session.profile?.locale);
  const rows = await getFuelReport(session.organization.id);

  const headers = [
    t(locale, "fleetNumber"),
    t(locale, "plateNumber"),
    t(locale, "fuelMonth"),
    t(locale, "fuelOdometer"),
    t(locale, "fuelKmMonth"),
    t(locale, "fuelLiters"),
    t(locale, "fuelPer100"),
    t(locale, "exportDeltaPct"),
    t(locale, "fuelAnomaly"),
  ];

  const data = rows.map((r) => [
    r.fleetNumber,
    r.plateNumber,
    r.periodMonth.slice(0, 7),
    r.odometer,
    r.km ?? "",
    Number(r.liters.toFixed(2)),
    r.lPer100 != null ? Number(r.lPer100.toFixed(1)) : "",
    r.trend ? Number(r.trend.deltaPct.toFixed(1)) : "",
    r.anomaly ? "!" : "",
  ]);

  const buffer = await buildWorkbook({
    sheetName: t(locale, "fuel"),
    headers,
    rows: data,
  });
  return xlsxResponse(buffer, "fuel-report.xlsx");
}
