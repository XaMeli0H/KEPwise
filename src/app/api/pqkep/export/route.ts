import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { getPqKepSummary } from "@/lib/pqkep/query";
import { buildWorkbook, xlsxResponse, type Cell } from "@/lib/export/workbook";
import { t, resolveLocale } from "@/lib/i18n/messages";

export async function GET() {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "compliance"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const locale = resolveLocale(session.profile?.locale);
  const s = await getPqKepSummary(session.organization.id);
  const tt = (k: string) => t(locale, k);

  const vehicles = tt("fleet");
  const employees = tt("employees");
  const drivers = tt("pqDrivers");
  const total = tt("exportTotal");

  const rows: Cell[][] = [
    [vehicles, total, s.vehicles.total],
    [vehicles, "≤3.5t (N1+M1)", s.vehicles.underThreshold],
    [vehicles, ">3.5t (N2+N3)", s.vehicles.over],
    [vehicles, "N1", s.vehicles.byClass.N1],
    [vehicles, "N2", s.vehicles.byClass.N2],
    [vehicles, "N3", s.vehicles.byClass.N3],
    [vehicles, "M1", s.vehicles.byClass.M1],
    [employees, total, s.employees.total],
    [employees, tt("pqFullTime"), s.employees.byType.full_time],
    [employees, tt("pqPartTime"), s.employees.byType.part_time],
    [employees, tt("pqTemporary"), s.employees.byType.temporary],
    [employees, tt("pqLentOut"), s.employees.byType.lent_out],
    [employees, tt("pqMiniJob"), s.employees.byType.mini_job],
    [employees, tt("pqBorrowed"), s.employees.byType.borrowed],
    [employees, tt("pqManagingDir"), s.employees.byType.managing_director],
    [employees, tt("pqUnknown"), s.employees.byType.unknown],
    [drivers, total, s.drivers.total],
    [drivers, tt("pqAusweisOk"), s.drivers.withAusweis],
    [drivers, tt("pqAusweisMissing"), s.drivers.missing.length],
  ];
  for (const d of s.drivers.missing) {
    rows.push([tt("pqAusweisMissing"), d.name.replace(/[\r\n]+/g, " "), d.reason]);
  }

  const headers = [tt("exportSection"), tt("exportMetric"), tt("exportValue")];

  const buffer = await buildWorkbook({
    sheetName: tt("compliance"),
    headers,
    rows,
  });
  return xlsxResponse(buffer, "pqkep-report.xlsx");
}
