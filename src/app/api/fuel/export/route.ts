import { getSessionContext } from "@/lib/auth/session";
import { getFuelReport } from "@/lib/fuel/query";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { parseExportFormat, pdfYearStart } from "@/lib/export/format";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { beginReportExport } from "@/lib/reports/export-db-server";

// Доступ — право fuel или «Отчёты»: читатель и журнал выгрузки выбирает
// beginReportExport (спек досье § 4, § 9). Не записан журнал — файла нет.
export async function GET(req: Request) {
  const format = parseExportFormat(new URL(req.url).searchParams.get("format"));
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });
  const start = await beginReportExport(session, { module: "fuel", report: "fuel_export", details: { format } });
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

  // PDF — только текущий год (решение владельца 02.10): «всё время» через пару
  // лет — десятки страниц. Excel и CSV — по-прежнему за всё время.
  const today = todayIn(session.organization.timezone);
  const since = format === "pdf" ? pdfYearStart(today) : null;
  const sheetRows = since ? data.filter((r) => String(r[3] ?? "") >= since.slice(0, 7)) : data;
  return sendSheets({
    sheets: [withEmptyNote({ sheetName: t(locale, "fuel"), headers, rows: sheetRows }, t(locale, "exportEmpty"))],
    format,
    file: {
      what: t(locale, "fileNameFuelReport"),
      // «Топливо» по месяцам читает машины и fuel_entries ОДНОЙ (активной) локации — не общие таблицы 230: подпись по ней.
      company: fileCompanyLabel(session),
      // День выгрузки — в поясе фирмы: ночью по Берлину UTC-дата была бы вчерашней.
      ...(since ? { period: { from: since, to: today } } : { date: today }),
    },
    locale,
  });
}
