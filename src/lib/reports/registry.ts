// Все отчёты программы в одном месте (решение владельца 10, 15.09). Новый отчёт —
// новая строка здесь; хаб и «Инструменты» читают только этот массив.
import type { SessionContext } from "@/types/database";
import { companyModuleLevel, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { canExportReports } from "@/lib/auth/report-access";
import { isAllScope, isPickScope, pickHref } from "@/lib/auth/scope";

export type ReportGroup = "dossier" | "exports" | "documents";
export type ReportEntry = {
  id: string; group: ReportGroup; titleKey: string; descKey: string;
  href: string | null; module: string | null; soon?: boolean; format?: "xlsx" | "html";
  /** Данные читает только клиент самого человека (RPC с verified_uid): право «Отчёты» без права модуля строку не открывает. */
  userReaderOnly?: boolean;
  /**
   * Отчёт работает во «Все локации» (07.10): читает по всем депо человека (досье,
   * отсутствия, численность) или на фирму (топливо). Без флага в общем режиме строка
   * серая «Выбери локацию» — отчёт по одной локации.
   */
  allScope?: true;
  /** Третья кнопка «Открыть» (02.11): PDF во вкладке по `&format=pdf&view=1`, без скачивания. */
  view?: true;
  /**
   * Файл и так на всю фирму при любой активной локации (мастерская общая, 246): в виде
   * «вся фирма» из головной пометка «только <головная>» была бы неправдой.
   */
  companyWide?: true;
};

export const REPORTS: ReportEntry[] = [
  { id: "vehicle_dossier", group: "dossier", titleKey: "rptVehicleDossier", descKey: "rptVehicleDossierDesc", href: "/reports/vehicle", module: null, allScope: true },
  // Досье сотрудника, как и досье машины, module === null: его открывает право
  // «Отчёты», а не право модуля. Состав документа режут права внутри
  // (src/lib/reports/employee/rights.ts): штрафы и ДТП — только с «ДТП и штрафы»,
  // больничные — никогда провайдеру.
  { id: "employee_dossier", group: "dossier", titleKey: "rptEmployeeDossier", descKey: "rptEmployeeDossierDesc", href: "/reports/employee", module: null, allScope: true },
  // Три строки топлива ведут на ОБЩИЙ экран «период + формат + язык» (решение 54), а не
  // отдают текущий период молча: бухгалтер закрывает август, и ему нужны обе половины
  // месяца, а файл уходит человеку, который интерфейса не видел.
  { id: "fuel_transactions_export", group: "exports", titleKey: "rptFuelTransactionsExport", descKey: "rptFuelTransactionsExportDesc", href: "/reports/fuel?report=transactions", module: "fuel", format: "xlsx", allScope: true },
  { id: "fuel_audit_export", group: "exports", titleKey: "rptFuelAuditExport", descKey: "rptFuelAuditExportDesc", href: "/reports/fuel?report=audit", module: "fuel", format: "xlsx", allScope: true },
  { id: "fuel_groups_export", group: "exports", titleKey: "rptFuelGroupsExport", descKey: "rptFuelGroupsExportDesc", href: "/reports/fuel?report=groups", module: "fuel", format: "xlsx", allScope: true },
  // Передачи карт — по локации (fuel_card_handovers активной; карты живут в депо): без allScope.
  { id: "fuel_cards_export", group: "exports", titleKey: "rptFuelCardsExport", descKey: "rptFuelCardsExportDesc", href: "/reports/fuel?report=cards", module: "fuel", format: "xlsx" },
  // Выгрузка ремонтов открыта по двум основаниям (route.ts): «Мастерская» в любой организации
  // фирмы ИЛИ «Отчёты». Строка видна ровно тем, кому её открывает эта функция по данным сессии:
  // «Отчёты» (canExportReports) или «Мастерская» в АКТИВНОЙ организации. Ограничение: человек
  // с «Мастерской» только в другом депо пройдёт маршрут, но строки не увидит — company-wide
  // право проверяет асинхронная функция базы, а реестр синхронный и живёт на данных сессии.
  { id: "maintenance_export", group: "exports", titleKey: "rptRepairsExport", descKey: "rptRepairsExportDesc", href: "/api/maintenance/export", module: "maintenance", format: "xlsx", companyWide: true },
  { id: "complaints_export", group: "exports", titleKey: "rptComplaintsExport", descKey: "rptComplaintsExportDesc", href: "/api/complaints/export", module: "claims", format: "xlsx" },
  { id: "warenschaden_export", group: "exports", titleKey: "rptWarenschadenExport", descKey: "rptWarenschadenExportDesc", href: "/api/warenschaden/export", module: "claims", format: "xlsx" },
  { id: "scheduling_export", group: "exports", titleKey: "rptAbsencesExport", descKey: "rptAbsencesExportDesc", href: "/api/scheduling/export", module: "scheduling", format: "xlsx", allScope: true, view: true },
  // «Численность персонала» (спек 03.10, A; с 12.10 — отчёт на экране по годам, выбор
  // файла там же блоком «Скачать файл»): бумажный лист клиента идёт блоками по годам.
  { id: "headcount_export", group: "exports", titleKey: "rptHeadcountExport", descKey: "rptHeadcountExportDesc", href: "/reports/headcount", module: "hr", format: "xlsx", allScope: true },
  // «Использование машин» (спек 03.10, B): экран месяца с E/W/S и правкой — выгрузка там же.
  { id: "fleet_usage_export", group: "exports", titleKey: "fuTitle", descKey: "rptFleetUsageDesc", href: "/fleet/usage", module: "fleet", format: "xlsx" },
  { id: "worktime_export", group: "exports", titleKey: "wtExportTitle", descKey: "wtExportDesc", href: "/worktime", module: "worktime", format: "xlsx", userReaderOnly: true },
  { id: "tourenplanung_export", group: "exports", titleKey: "tpTitle", descKey: "rptTourenplanungDesc", href: "/api/tourenplanung/export", module: "scheduling", format: "xlsx" },
  // Месячный лист курьеров FLEX: месяц по умолчанию — прошлый (отчёт сдают за закрытый). Одна локация, без allScope.
  { id: "courier_month_export", group: "exports", titleKey: "rptCourierMonth", descKey: "rptCourierMonthDesc", href: "/api/tourenplanung/courier-month", module: "scheduling", format: "xlsx" },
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
  // Выгрузка ремонтов — по праву на мастерскую в любой локации фирмы: мастерская общая, и
  // сам маршрут выгрузки решает так же.
  const has = (module: string) =>
    hasModuleAccess(session, module) || (module === "maintenance" && companyModuleLevel(session, module) !== null);
  return REPORTS.filter((r) => r.module !== null && (isAdmin(session) || has(r.module)));
}

export function showReportsHub(session: SessionContext): boolean {
  return visibleReports(session).length > 0;
}

export type ReportAvailability = "open" | "soon" | "support_only" | "pick_location" | "head_only";

/**
 * Доступность СТРОКИ хаба, а не всего списка (round 1 ревью): раньше только
 * досье (module === null) проверялось на «наблюдатель без сессии поддержки»,
 * а строки выгрузок модулей (fuel_cards_export и т. д.) рендерились обычной
 * ссылкой — наблюдатель видел выгрузку кликабельной и получал голый
 * 403 вместо объяснения (спек § 4: строка видна, но помечена «доступно в
 * сессии поддержки»).
 *
 * - "soon" — обещанного экрана ещё нет (`soon` или пустой `href`); это сильнее
 *   наблюдателя — «скоро» не становится живой ссылкой ни при какой сессии.
 * - "support_only" — строка видна, но выгрузка закрыта: ТОЛЬКО наблюдатель провайдера
 *   без открытой сессии поддержки (весь хаб — массовая выгрузка данных клиента,
 *   это не то же самое, что посмотреть экран). Человек без права на досье строку
 *   досье не получает вовсе — это решает visibleReports, а не пометка (IS3).
 * - "pick_location" — «Все локации» (07.10), а отчёт работает по одной локации
 *   (нет `allScope`): серая строка «Выбери локацию» со ссылкой (pickTarget). Слабее
 *   «скоро» (экрана нет ни в одной локации) и «в сессии поддержки» (выбор депо не
 *   откроет выгрузку наблюдателю; в общий режим он и не попадает).
 * - "head_only" — «Hauptstandort» как вид фирмы (12.10), а отчёт по одной локации: открыт,
 *   считает головную, строка подписана «только <локация>».
 * - "open" — обычная ссылка.
 */
export function rowAvailability(session: SessionContext, row: ReportEntry): ReportAvailability {
  if (row.soon || !row.href) return "soon";
  if (session.isPlatformAdmin && session.observerMode && !session.supportMode) return "support_only";
  if (isPickScope(session) && !row.allScope) return "pick_location";
  // «Hauptstandort» = вся фирма (12.10), а этот отчёт считает одну локацию: он открыт и
  // считает головную — и строка говорит это прямо, иначе файл по одной локации приняли бы
  // за итог фирмы.
  if (isAllScope(session) && !row.allScope && !row.companyWide) return "head_only";
  return "open";
}

/**
 * Экран топлива `/reports/fuel?report=<id>` в «Все локации»: отчёт открыт, только если
 * его строка реестра общая (`allScope`). «Передачи карт» — по локации: в общем виде их
 * нет в выборе, а прямой адрес ведёт на «Выбери локацию».
 */
export function fuelScreenReportAllScope(report: string): boolean {
  return REPORTS.some((r) => r.href === `/reports/fuel?report=${report}` && r.allScope === true);
}

/**
 * Куда ведёт строка «Выбери локацию»: страница отчёта — на неё же после выбора депо.
 * Файл (`/api/…`) — на хаб отчётов: переход по адресу выгрузки скачал бы файл, а
 * человек остался бы на служебной странице выбора, не видя, что локация сменилась.
 */
export function pickTarget(row: ReportEntry): string {
  const href = row.href ?? "/reports";
  return pickHref(href.startsWith("/api/") ? "/reports" : href);
}
