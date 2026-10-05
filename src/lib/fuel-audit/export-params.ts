// src/lib/fuel-audit/export-params.ts — что выбирает человек на общем экране выгрузок
// топлива и как этот выбор превращается в адрес маршрута (решение 54).
//
// Модуль ЧИСТЫЙ и живёт по обе стороны: его читает клиентская форма, поэтому
// `messages.ts` сюда не импортируется — он тянет все шесть словарей в браузер.
// Разбор языка документа поэтому лежит в `export-request.ts` (только сервер).
import type { ExportFormat } from "@/lib/export/format";
import type { Period } from "./period";

export type FuelReportId = "transactions" | "audit" | "groups" | "cards";

/**
 * Строки реестра отчётов ведут на один экран (решение 54): бухгалтер закрывает
 * август, и ему нужны обе половины месяца, а не «текущий период» молча.
 */
export const FUEL_REPORTS: readonly {
  id: FuelReportId;
  titleKey: string;
  descKey: string;
  path: string;
}[] = [
  {
    id: "transactions",
    titleKey: "rptFuelTransactionsExport",
    descKey: "rptFuelTransactionsExportDesc",
    path: "/api/fuel/transactions/export",
  },
  { id: "audit", titleKey: "rptFuelAuditExport", descKey: "rptFuelAuditExportDesc", path: "/api/fuel/audit/export" },
  { id: "groups", titleKey: "rptFuelGroupsExport", descKey: "rptFuelGroupsExportDesc", path: "/api/fuel/groups/export" },
  // Передачи карт (05.10): протокол «у кого была карта» — имена в нём всегда, галочки нет.
  { id: "cards", titleKey: "rptFuelCardsExport", descKey: "rptFuelCardsExportDesc", path: "/api/fuel/cards/export" },
];

/** У отчёта есть галочка «Имена водителей» (решение 47). У передач карт её нет: без имени протокол пуст. */
export function fuelReportHasNamesToggle(report: FuelReportId): boolean {
  return report !== "cards";
}

const IDS: FuelReportId[] = FUEL_REPORTS.map((r) => r.id);

export function parseFuelReport(raw: string | null | undefined): FuelReportId {
  return IDS.includes(raw as FuelReportId) ? (raw as FuelReportId) : "transactions";
}

/** Адрес экрана выбора — из строки реестра и из ссылок «выгрузить» на экранах топлива. */
export function fuelExportScreenHref(report: FuelReportId): string {
  return `/reports/fuel?report=${report}`;
}

export type FuelExportChoice = {
  report: FuelReportId;
  period: Period;
  /** Язык ДОКУМЕНТА, выбирается отдельно от языка интерфейса: файл уходит чужому человеку. */
  locale: string;
  format: ExportFormat;
  /** Имена водителей. По умолчанию СНЯТО (решение 47) — в файле «Водитель 1…N». */
  names: boolean;
};

/**
 * Адрес выгрузки. Период передаётся так же, как во всех экранах топлива
 * (`periodFromSearch`), чтобы маршрут и экран понимали его одинаково.
 */
export function fuelExportHref(choice: FuelExportChoice): string {
  const entry = FUEL_REPORTS.find((r) => r.id === choice.report) ?? FUEL_REPORTS[0];
  const q = new URLSearchParams({ preset: choice.period.preset, anchor: choice.period.from });
  if (choice.period.preset === "custom") {
    q.set("from", choice.period.from);
    q.set("to", choice.period.to);
  }
  q.set("locale", choice.locale);
  q.set("format", choice.format);
  // Галочки нет — параметра нет: «names=0» в ссылке, которой поделились, читалось бы
  // как «имена выключил я», хотя это просто умолчание.
  if (choice.names && fuelReportHasNamesToggle(choice.report)) q.set("names", "1");
  return `${entry.path}?${q}`;
}
