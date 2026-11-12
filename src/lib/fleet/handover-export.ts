// «Передачи машин за период» файлом — PDF и Excel (12.11, просьба аудитора топлива:
// «скачать PDF и распечатать… чтобы это было структурно»). ЧИСТЫЙ модуль: события журнала
// и готовые функции подписей/форматов приходят снаружи, «сейчас» — тоже (new Date() здесь
// нет), поэтому сборка проверяется без базы и без часов.
//
// Один и тот же набор строк идёт в оба формата: PDF — блоки по машинам (рамка, итог,
// строка «на начало периода»), Excel — одна таблица для фильтра, вторым листом «На начало
// периода». Имена водителей и «кто оформил» стоят всегда (решения 05.10 и 15.09): это
// протокол передач, а не оценка поведения.
import type { Cell } from "@/lib/export/workbook";
import { PDF_UNBROKEN_ROWS, type PdfCell, type PdfGroup } from "@/lib/export/pdf-table";
import { handoverReasonBadge, summarizeVehicleHandovers, type VehicleHandoverEvent } from "./handover-journal";

/**
 * Предел PDF (решение 10). После ускорения табличных PDF (лист собирается кусками) блоками:
 * 1 000 строк ≈ 4,7 с, 3 000 ≈ 14,3 с; до ускорения — 14 с и 132 с. 1 500 — запас на
 * медленном сервере внутри 60 с функции.
 */
export const PDF_ROW_LIMIT = 1500;

/** У кого машина была в день перед началом периода: водитель, депо или неизвестно. */
export type HolderAtStart =
  | { kind: "driver"; employeeId: string }
  | { kind: "depot" }
  | { kind: "unknown" };

/** Машина без передач в периоде: водитель периода (null — в депо). */
export type IdleVehicle = { vehicleId: string; plate: string; archived: boolean; employeeId: string | null };

export type HandoverExportData = {
  events: VehicleHandoverEvent[];
  /** Госномер по id машины. */
  vehicles: Map<string, string>;
  /** Машины в архиве — у заголовка пометка. */
  archived: Set<string>;
  employees: Map<string, string>;
  authors: Map<string, string>;
  /** Исправленный пробег акта (221); `correctKm: null` — аннулирован без верного числа. */
  odometerFixes: Map<string, { correctKm: number | null }>;
  /** Держатель на начало периода по машине; нет записи — «нет данных». */
  starts: Map<string, HolderAtStart>;
  /** Машины без передач в периоде — списком в конце файла. */
  idle?: IdleVehicle[];
};

export type HandoverExportLabels = {
  t: (key: string) => string;
  tf: (key: string, params: Record<string, string>) => string;
  /** ГГГГ-ММ-ДД → дата документа. */
  day: (iso: string) => string;
  /** Момент (ISO) → «14:32» в поясе компании. */
  time: (iso: string) => string;
  /** Момент (ISO) → ГГГГ-ММ-ДД в поясе компании. */
  dayOf: (iso: string) => string;
  /** Число километров → «12 345» на языке документа. */
  km: (n: number) => string;
  /** Момент (ISO) → «12.11.2026 14:05» — для строки «Stand». */
  dateTime: (iso: string) => string;
  /** Момент формирования файла (ISO) — передаётся снаружи. */
  generatedAt: string;
};

export type HandoverExport = {
  /** PDF: заголовки таблицы внутри блока (госномер — в заголовке блока). */
  headers: string[];
  groups: PdfGroup[];
  /** Excel: госномер первой колонкой, дата и время — отдельно, пробег числом. */
  excelHeaders: string[];
  excelRows: Cell[][];
  /** Колонки Excel, где ISO-строка должна стать настоящей датой. */
  dateColumns: number[];
  /** Лист «На начало периода»: госномер — держатель, для машин файла. */
  startHeaders: string[];
  startRows: Cell[][];
  startSheetName: string;
  /** Список «без передач в периоде»: госномер · водитель периода (пустой — листа нет). */
  idleHeaders: string[];
  idleRows: Cell[][];
  idleSheetName: string;
  /** Имя первого листа PDF под заголовком документа («Передачи за период»). */
  handoversSheetName: string;
  /** Итог периода (те же четыре числа, что на экране). */
  summary: string;
  /** Итог, пояснение и «Stand: …» — над таблицей в PDF, под таблицей в Excel. */
  notes: string[];
  rowCount: number;
  empty: boolean;
};

export function buildHandoverExport(d: HandoverExportData, l: HandoverExportLabels): HandoverExport {
  const plateOf = (vehicleId: string) => d.vehicles.get(vehicleId) ?? "—";
  const titleOf = (vehicleId: string) =>
    d.archived.has(vehicleId) ? l.tf("vhExpArchived", { plate: plateOf(vehicleId) }) : plateOf(vehicleId);
  // Сотрудник есть, имени нет — читатель его не видит (переехал в чужую локацию): пишем это
  // прямо, а не «—», которое выглядело бы как «водителя не было».
  const nameOf = (employeeId: string | null) =>
    employeeId ? (d.employees.get(employeeId) ?? l.t("vhExpNameUnavailable")) : "";

  // Машины файла: по госномеру, при равенстве — по id (архивная и новая с одним номером).
  const byVehicle = new Map<string, VehicleHandoverEvent[]>();
  for (const e of d.events) {
    const list = byVehicle.get(e.vehicleId) ?? [];
    list.push(e);
    byVehicle.set(e.vehicleId, list);
  }
  const vehicleIds = [...byVehicle.keys()].sort(
    (a, b) => plateOf(a).localeCompare(plateOf(b), "de", { numeric: true }) || (a < b ? -1 : a > b ? 1 : 0),
  );

  const startText = (vehicleId: string): string => {
    const s = d.starts.get(vehicleId) ?? { kind: "unknown" as const };
    if (s.kind === "driver") return l.tf("vhExpStartDriver", { name: nameOf(s.employeeId) });
    return l.t(s.kind === "depot" ? "vhExpStartDepot" : "vhExpStartUnknown");
  };

  // Лист «На начало периода»: в ячейке просто значение (имя / Depot / нет данных) — колонку
  // можно фильтровать; фраза «На начало периода: …» стоит только в PDF-блоке.
  const holderCell = (vehicleId: string): string => {
    const s = d.starts.get(vehicleId) ?? { kind: "unknown" as const };
    if (s.kind === "driver") return nameOf(s.employeeId);
    return l.t(s.kind === "depot" ? "replaceReturnToBase" : "vhExpHolderUnknown");
  };

  const headers = ["vhExpColSigned", "fcRptColEvent", "vhExpColDriver", "vhExpColKm", "vhExpColReason", "fcRptColRecordedBy", "fcRptColNote"].map(l.t);
  const excelHeaders = [
    "plateNumber",
    "vhExpColSigned",
    "vhExpColTime",
    "fcRptColEvent",
    "vhExpColDriver",
    "vhExpColKm",
    "vhExpColKmFixed",
    "vhExpColReason",
    "fcRptColRecordedBy",
    "fcRptColNote",
  ].map(l.t);

  const groups: PdfGroup[] = [];
  const excelRows: Cell[][] = [];
  for (const vehicleId of vehicleIds) {
    // По моменту подписания, старые сверху: на бумаге месяц сверяют по порядку.
    const events = [...(byVehicle.get(vehicleId) ?? [])].sort((a, b) => a.at.localeCompare(b.at) || (a.id < b.id ? -1 : 1));
    const title = titleOf(vehicleId);
    const pdfRows: PdfCell[][] = [];
    for (const e of events) {
      const fix = d.odometerFixes.get(e.id);
      const corrected = fix && fix.correctKm !== null ? fix.correctKm : null;
      const event = l.t(e.kind === "issued" ? "vhExpIssued" : "vhExpReturned");
      const reason = handoverReasonBadge(e, l.t) ?? "";
      const author = e.recordedBy ? d.authors.get(e.recordedBy) || "—" : "—";
      const day = l.dayOf(e.at);
      pdfRows.push([
        `${l.day(day)} ${l.time(e.at)}`,
        event,
        nameOf(e.employeeId),
        corrected !== null ? `${l.km(e.odometerKm)} → ${l.km(corrected)}` : l.km(e.odometerKm),
        reason,
        author,
        e.note,
      ]);
      excelRows.push([title, day, l.time(e.at), event, nameOf(e.employeeId), e.odometerKm, corrected, reason, author, e.note]);
    }
    const issued = events.filter((e) => e.kind === "issued").length;
    const blockSummary = `${l.tf("vhExpBlockSummary", { issued: String(issued), returned: String(events.length - issued) })}\n${startText(vehicleId)}`;
    // Длинная машина — несколько блоков подряд: больше PDF_UNBROKEN_ROWS строк блок рвётся
    // между страницами без повтора заголовка, и вторая страница осталась бы безымянной.
    for (let from = 0; from < pdfRows.length; from += PDF_UNBROKEN_ROWS) {
      const first = from === 0;
      groups.push({
        title: first ? title : l.tf("vhExpContinued", { plate: title }),
        ...(first ? { summary: blockSummary } : {}),
        rows: pdfRows.slice(from, from + PDF_UNBROKEN_ROWS),
      });
    }
  }

  const sum = summarizeVehicleHandovers(d.events);
  const summary = l.tf("vhExpSummary", {
    issued: String(sum.issued),
    returned: String(sum.returned),
    vehicles: String(sum.vehicles),
    drivers: String(sum.drivers),
  });

  const idleRows: Cell[][] = [...(d.idle ?? [])]
    .sort((a, b) => a.plate.localeCompare(b.plate, "de", { numeric: true }) || (a.vehicleId < b.vehicleId ? -1 : a.vehicleId > b.vehicleId ? 1 : 0))
    .map((v) => [
      v.archived ? l.tf("vhExpArchived", { plate: v.plate }) : v.plate,
      v.employeeId ? nameOf(v.employeeId) : l.t("replaceReturnToBase"),
    ]);

  return {
    idleHeaders: [l.t("plateNumber"), l.t("vhExpColPeriodDriver")],
    idleRows,
    idleSheetName: l.t("vhExpSheetNone"),
    handoversSheetName: l.t("vhExpSheetHandovers"),
    headers,
    groups,
    excelHeaders,
    excelRows,
    dateColumns: [1],
    startHeaders: [l.t("plateNumber"), l.t("vhExpSheetStart")],
    startRows: vehicleIds.map((id) => [titleOf(id), holderCell(id)]),
    startSheetName: l.t("vhExpSheetStart"),
    summary,
    notes: [summary, l.t("vhExpLegend"), l.tf("invProtoAsOf", { date: l.dateTime(l.generatedAt) })],
    rowCount: d.events.length,
    empty: d.events.length === 0,
  };
}
