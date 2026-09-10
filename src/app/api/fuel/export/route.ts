import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { getFuelReport } from "@/lib/fuel/query";
import { buildWorkbook, xlsxResponse } from "@/lib/export/workbook";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { companyFileName } from "@/lib/export/file-name";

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

  // Mixed units in one sheet (litres for combustion, kWh for electric), so the
  // amount columns are unit-neutral and a dedicated fuel-type column disambiguates.
  const fuelName: Record<string, string> = {
    diesel: t(locale, "fuelDiesel"),
    petrol: t(locale, "fuelPetrol"),
    electric: t(locale, "fuelElectric"),
  };

  const headers = [
    t(locale, "fleetNumber"),
    t(locale, "plateNumber"),
    t(locale, "fuelType"),
    t(locale, "fuelMonth"),
    t(locale, "fuelOdometer"),
    t(locale, "fuelKmMonth"),
    t(locale, "fuelAmount"),
    t(locale, "fuelAmountPer100"),
    t(locale, "exportDeltaPct"),
    t(locale, "fuelAnomaly"),
  ];

  const data = rows.map((r) => [
    r.fleetNumber,
    r.plateNumber,
    fuelName[r.fuelType] ?? r.fuelType,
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
  return xlsxResponse(buffer, companyFileName(session.organization.name, "fuel-report"));
}
