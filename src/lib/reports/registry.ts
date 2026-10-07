// Все отчёты программы в одном месте (решение владельца 10, 15.09). Новый отчёт —
// новая строка здесь; хаб и «Инструменты» читают только этот массив.
import type { SessionContext } from "@/types/database";
import { hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { canExportReports } from "@/lib/auth/report-access";

export type ReportGroup = "dossier" | "exports" | "documents";
export type ReportEntry = {
  id: string; group: ReportGroup; titleKey: string; descKey: string;
  href: string | null; module: string | null; soon?: boolean; format?: "xlsx" | "html";
  /** Данные читает только клиент самого человека (RPC с verified_uid): право «Отчёты» без права модуля строку не открывает. */
  userReaderOnly?: boolean;
};

export const REPORTS: ReportEntry[] = [
  { id: "vehicle_dossier", group: "dossier", titleKey: "rptVehicleDossier", descKey: "rptVehicleDossierDesc", href: "/reports/vehicle", module: null },
  // Досье сотрудника, как и досье машины, module === null: его открывает право
  // «Отчёты», а не право модуля. Состав документа режут права внутри
  // (src/lib/reports/employee/rights.ts): штрафы и ДТП — только с «ДТП и штрафы»,
  // больничные — никогда провайдеру.
  { id: "employee_dossier", group: "dossier", titleKey: "rptEmployeeDossier", descKey: "rptEmployeeDossierDesc", href: "/reports/employee", module: null },
  { id: "fuel_export", group: "exports", titleKey: "fuel", descKey: "rptFuelExportDesc", href: "/api/fuel/export", module: "fuel", format: "xlsx" },
  // Три строки топлива ведут на ОБЩИЙ экран «период + формат + язык» (решение 54), а не
  // отдают текущий период молча: бухгалтер закрывает август, и ему нужны обе половины
  // месяца, а файл уходит человеку, который интерфейса не видел.
  { id: "fuel_transactions_export", group: "exports", titleKey: "rptFuelTransactionsExport", descKey: "rptFuelTransactionsExportDesc", href: "/reports/fuel?report=transactions", module: "fuel", format: "xlsx" },
  { id: "fuel_audit_export", group: "exports", titleKey: "rptFuelAuditExport", descKey: "rptFuelAuditExportDesc", href: "/reports/fuel?report=audit", module: "fuel", format: "xlsx" },
  { id: "fuel_groups_export", group: "exports", titleKey: "rptFuelGroupsExport", descKey: "rptFuelGroupsExportDesc", href: "/reports/fuel?report=groups", module: "fuel", format: "xlsx" },
  { id: "fuel_cards_export", group: "exports", titleKey: "rptFuelCardsExport", descKey: "rptFuelCardsExportDesc", href: "/reports/fuel?report=cards", module: "fuel", format: "xlsx" },
  { id: "maintenance_export", group: "exports", titleKey: "rptRepairsExport", descKey: "rptRepairsExportDesc", href: "/api/maintenance/export", module: "maintenance", format: "xlsx" },
  { id: "complaints_export", group: "exports", titleKey: "rptComplaintsExport", descKey: "rptComplaintsExportDesc", href: "/api/complaints/export", module: "claims", format: "xlsx" },
  { id: "scheduling_export", group: "exports", titleKey: "rptAbsencesExport", descKey: "rptAbsencesExportDesc", href: "/api/scheduling/export", module: "scheduling", format: "xlsx" },
  // «Численность по месяцам» (спек 03.10, A): экран выбора годов/языка/формата, а не файл
  // молча — бумажный лист клиента идёт блоками по годам (2023–2026).
  { id: "headcount_export", group: "exports", titleKey: "rptHeadcountExport", descKey: "rptHeadcountExportDesc", href: "/reports/headcount", module: "hr", format: "xlsx" },
  // «Использование машин» (спек 03.10, B): экран месяца с E/W/S и правкой — выгрузка там же.
  { id: "fleet_usage_export", group: "exports", titleKey: "fuTitle", descKey: "rptFleetUsageDesc", href: "/fleet/usage", module: "fleet", format: "xlsx" },
  { id: "worktime_export", group: "exports", titleKey: "wtExportTitle", descKey: "wtExportDesc", href: "/worktime", module: "worktime", format: "xlsx", userReaderOnly: true },
  { id: "tourenplanung_export", group: "exports", titleKey: "tpTitle", descKey: "rptTourenplanungDesc", href: "/api/tourenplanung/export", module: "scheduling", format: "xlsx" },
];

export function visibleReports(session: SessionContext): ReportEntry[] {
  // Наблюдатель провайдера: строки видны, выгрузка — только в сессии поддержки.
  if (session.isPlatformAdmin && session.observerMode) return REPORTS;
  if (canExportReports(session)) {
    // Выгрузка «только клиентом человека» (учёт времени: данные отдаёт функция базы по праву
    // модуля) по одному праву «Отчёты» не открывается — строка вела бы на редирект и 403.
    const ownRight = (r: ReportEntry) => !r.userReaderOnly || (r.module !== null && (isAdmin(session) || hasModuleAccess(session, r.module)));
    return REPORTS.filter(ownRight);
  }
  // Досье (module === null) — только по праву «Отчёты» (canExportReports). isAdmin и
  // hasModuleAccess пропускают платформенного админа и в СВОЕЙ организации, где он
  // обычный член (IS3): досье ему без «Отчётов» не показываем, выгрузки модулей — по праву модуля.
  return REPORTS.filter((r) => r.module !== null && (isAdmin(session) || hasModuleAccess(session, r.module)));
}

export function showReportsHub(session: SessionContext): boolean {
  return visibleReports(session).length > 0;
}

export type ReportAvailability = "open" | "soon" | "support_only";

/**
 * Доступность СТРОКИ хаба, а не всего списка (round 1 ревью): раньше только
 * досье (module === null) проверялось на «наблюдатель без сессии поддержки»,
 * а строки выгрузок модулей (fuel_export и т. д.) рендерились обычной
 * ссылкой — наблюдатель видел /api/fuel/export кликабельным и получал голый
 * 403 вместо объяснения (спек § 4: строка видна, но помечена «доступно в
 * сессии поддержки»).
 *
 * - "soon" — обещанного экрана ещё нет (`soon` или пустой `href`); это сильнее
 *   наблюдателя — «скоро» не становится живой ссылкой ни при какой сессии.
 * - "support_only" — строка видна, но выгрузка закрыта: ТОЛЬКО наблюдатель провайдера
 *   без открытой сессии поддержки (весь хаб — массовая выгрузка данных клиента,
 *   это не то же самое, что посмотреть экран). Человек без права на досье строку
 *   досье не получает вовсе — это решает visibleReports, а не пометка (IS3).
 * - "open" — обычная ссылка.
 */
export function rowAvailability(session: SessionContext, row: ReportEntry): ReportAvailability {
  if (row.soon || !row.href) return "soon";
  if (session.isPlatformAdmin && session.observerMode && !session.supportMode) return "support_only";
  return "open";
}
