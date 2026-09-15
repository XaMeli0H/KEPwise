// Все отчёты программы в одном месте (решение владельца 10, 15.09). Новый отчёт —
// новая строка здесь; хаб и «Инструменты» читают только этот массив.
import type { SessionContext } from "@/types/database";
import { hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { canExportReports } from "@/lib/auth/report-access";

export type ReportGroup = "dossier" | "exports" | "documents";
export type ReportEntry = {
  id: string; group: ReportGroup; titleKey: string; descKey: string;
  href: string | null; module: string | null; soon?: boolean; format?: "xlsx" | "html";
};

export const REPORTS: ReportEntry[] = [
  { id: "vehicle_dossier", group: "dossier", titleKey: "rptVehicleDossier", descKey: "rptVehicleDossierDesc", href: "/reports/vehicle", module: null },
  { id: "employee_dossier", group: "dossier", titleKey: "rptEmployeeDossier", descKey: "rptEmployeeDossierDesc", href: null, module: null, soon: true },
  { id: "fuel_export", group: "exports", titleKey: "fuel", descKey: "rptFuelExportDesc", href: "/api/fuel/export", module: "fuel", format: "xlsx" },
  { id: "maintenance_export", group: "exports", titleKey: "rptRepairsExport", descKey: "rptRepairsExportDesc", href: "/api/maintenance/export", module: "maintenance", format: "xlsx" },
  { id: "complaints_export", group: "exports", titleKey: "rptComplaintsExport", descKey: "rptComplaintsExportDesc", href: "/api/complaints/export", module: "claims", format: "xlsx" },
  { id: "scheduling_export", group: "exports", titleKey: "rptAbsencesExport", descKey: "rptAbsencesExportDesc", href: "/api/scheduling/export", module: "scheduling", format: "xlsx" },
  { id: "tourenplanung_export", group: "exports", titleKey: "tpTitle", descKey: "rptTourenplanungDesc", href: "/api/tourenplanung/export", module: "scheduling", format: "xlsx" },
  { id: "marktzugang_report", group: "documents", titleKey: "marktzugang", descKey: "rptMarktzugangDesc", href: "/marktzugang/report", module: "compliance", format: "html" },
];

export function visibleReports(session: SessionContext): ReportEntry[] {
  if (canExportReports(session) || isAdmin(session)) return REPORTS;
  if (session.isPlatformAdmin) return REPORTS; // наблюдатель: строки видны, выгрузка — только в сессии поддержки
  return REPORTS.filter((r) => r.module !== null && hasModuleAccess(session, r.module));
}

export function showReportsHub(session: SessionContext): boolean {
  return visibleReports(session).length > 0;
}
