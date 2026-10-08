// «Расход по группам» в Excel или CSV: лист групп с медианой и границей, лист машин.
//
// Доступ — право fuel или «Отчёты»; читателя и журнал выбирает beginReportExport.
// Цифры — по всей фирме (230, решение владельца 2) при праве «Топливо»; при одном праве
// «Отчёты» — по локациям, где человек состоит (`fuelExportScope`). Группа сравнения —
// по локации машины (решение 46), как у правила A11 и экрана «Аналитика».
//
// Имена водителей по умолчанию ВЫКЛЮЧЕНЫ (решение 47): «расход выше группы» — оценка
// поведения, и файл, ушедший внешнему бухгалтеру, не отозвать.
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { createPeople } from "@/lib/reports/people";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { parseFuelExportRequest } from "@/lib/fuel-audit/export-request";
import { loadGroupsExport } from "@/lib/fuel-audit/groups-export-server";
import { fuelExportScope } from "@/lib/fuel-audit/export-scope-server";
import { groupSheet, vehicleSheet, type GroupExportVehicle } from "@/lib/fuel-audit/groups-export-rows";

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });

  const tz = session.organization.timezone;
  const { period, locale, format, showNames } = parseFuelExportRequest(
    new URL(request.url).searchParams,
    resolveLocale(session.profile?.locale),
    todayIn(tz),
  );

  const start = await beginReportExport(session, {
    module: "fuel",
    report: "fuel_groups_export",
    details: { format, from: period.from, to: period.to, documentLocale: locale, names: showNames },
  });
  if (!start.ok) return start.response;

  // Граница данных локаций — по читателю, которого выбрал гард выгрузки (после него).
  const scope = await fuelExportScope(session, start.reader);
  const data = await loadGroupsExport(start.db, start.orgId, tz, period, scope);
  const people = createPeople(data.people, {
    showNames,
    driverWord: t(locale, "rptWordDriver"),
    deletedWord: t(locale, "rptWordDeleted"),
    unknownWord: "",
  });

  const labels = { t: (key: string) => t(locale, key) };
  const vehicles: GroupExportVehicle[] = data.vehicles.map(({ driverId, ...v }) => ({
    ...v,
    driver: people.name(driverId),
  }));

  return sendSheets({
    sheets: [
      {
        sheetName: t(locale, "fuelExportSheetGroups"),
        ...withEmptyNote(groupSheet(vehicles, data.stats, labels), t(locale, "fuelExportEmpty")),
      },
      {
        sheetName: t(locale, "fuelExportSheetVehicles"),
        ...withEmptyNote(vehicleSheet(vehicles, data.stats, labels), t(locale, "fuelExportEmpty")),
      },
    ],
    format,
    // «Что» — на языке документа, фирма — с депо, период — датами (спек § 2).
    file: { what: t(locale, "rptFuelGroupsExport"), company: fileCompanyLabel(session, "company"), period },
    locale,
  });
}
