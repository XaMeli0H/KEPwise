import { getSessionContext } from "@/lib/auth/session";
import { getFuelReport } from "@/lib/fuel/query";
import { buildWorkbook, xlsxResponse } from "@/lib/export/workbook";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { companyFileName } from "@/lib/export/file-name";
import { beginReportExport } from "@/lib/reports/export-db-server";

// Доступ — право fuel или «Отчёты»: читатель и журнал выгрузки выбирает
// beginReportExport (спек досье § 4, § 9). Не записан журнал — файла нет.
export async function GET() {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });
  const start = await beginReportExport(session, { module: "fuel", report: "fuel_export", details: { format: "xlsx" } });
  if (!start.ok) return start.response;

  const locale = resolveLocale(session.profile?.locale);
  const rows = await getFuelReport(start.orgId, start.db);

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
    // Машины в архиве в выгрузке есть (учёт по HGB — 10 лет), и видно, какие именно.
    t(locale, "fuelExportVehicleStatus"),
  ];

  const data = rows.map((r) => [
    r.fleetNumber,
    r.plateNumber,
    fuelName[r.fuelType] ?? r.fuelType,
    r.periodMonth.slice(0, 7),
    // Пробег на конец месяца по журналу; точки нет — пустая ячейка, а не ноль и не
    // число из месячной строки.
    r.odometer ?? "",
    r.km ?? "",
    Number(r.liters.toFixed(2)),
    r.lPer100 != null ? Number(r.lPer100.toFixed(1)) : "",
    r.trend ? Number(r.trend.deltaPct.toFixed(1)) : "",
    r.anomaly ? "!" : "",
    r.isArchived ? t(locale, "rptArchivedNoDate") : "",
  ]);

  const buffer = await buildWorkbook({
    sheetName: t(locale, "fuel"),
    headers,
    rows: data,
  });
  return xlsxResponse(buffer, companyFileName(session.organization.name, "fuel-report"));
}
