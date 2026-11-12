// Образцы входа PDF итога месяца для тестов (не тест сам по себе).
import { SUMMARY_VERSION, type MonthSummarySnapshot } from "./month-summary";
import type { PeopleDirectory, PersonLine, SummaryScreenModel } from "./month-summary-screen";
import type { SummaryPdfInput } from "./month-summary-pdf";
import { buildSummaryReport, type ReportInput, type SummaryReport } from "./month-summary-report";
import type { FindingRow } from "./findings-query";
import type { FuelAuditMonthEvent } from "@/types/database";
import type { Locale } from "@/lib/i18n/messages";
import { monthLabel } from "./month-label";

/** Число страниц по объектам /Type /Page (без /Pages). */
export const pageCount = (buf: Buffer) => (buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;

export function person(over: Partial<PersonLine> = {}): PersonLine {
  return {
    key: "emp:1", kind: "person", title: "Иван Петров", former: false, erased: false,
    cards: ["7001 1234"], plates: ["B-KW 21"], vehicleGone: false,
    violations: 3, liters: 120.5, netEur: 210.4, streak: 1, findingIds: ["f1"], link: "block", comments: [],
    ...over,
  };
}

type Over = {
  locale?: Locale; name?: string; people?: PersonLine[]; hidden?: PersonLine[]; note?: string; violations?: number;
  estimateEur?: number | null; overLiters?: number; unpricedFills?: number; fleetEstimated?: boolean; companyWide?: boolean;
  prev?: boolean; changedDecisions?: number; collected?: boolean; signedBy?: string | null;
  violationUnpricedFills?: number;
  /** Живых заправок в снимке; 0 — месяц без заправок. */
  liveFills?: number;
  /** Медиана парка; null — нет машин с проверенным расходом (группы тогда пусты). */
  median?: number | null;
  noConsumption?: number;
  objectionDeadline?: string | null;
  /** Момент подписи (ISO); по его дню в поясе фирмы PDF решает, истёк ли срок возражения. */
  signedAt?: string;
  /** Блоки 8–9; по умолчанию null — PDF без них (строка «приложить не удалось»). */
  report?: SummaryReport | null;
  /** Момент, на который печатаются решения и сверяется срок возражения (скачанный файл). */
  asOf?: string;
};

export function pdfInput(o: Over = {}): SummaryPdfInput {
  const violations = o.violations ?? 4;
  const summary = {
    v: SUMMARY_VERSION, month: "2026-10",
    money: {
      spentNet: 12345.6, liveFills: o.liveFills ?? 80, unpricedFills: o.unpricedFills ?? 0, priceSource: "invoice",
      violationNet: violations ? 543.21 : 0, violationFills: violations, violationLiters: violations ? 321.5 : 0,
      violationUnpricedFills: o.violationUnpricedFills ?? 0,
      overNorm: { liters: o.overLiters ?? 0, vehicles: o.overLiters ? 2 : 0, estimateEur: o.estimateEur === undefined ? null : o.estimateEur, unpricedFindings: o.overLiters ? 1 : 0 },
    },
    counts: { violations, peopleWithViolations: violations ? 2 : 0 },
    prevMonthHadSnapshot: o.prev ?? true,
    people: [],
    outcome: { ok: 10, wrongVehicle: 1, violation: violations, byRule: [
      // Настоящие ключи названий правил (как в снимке): одна «Остальные» в конце, а не две.
      { key: "auditRuleOffHours", n: 12 }, { key: "other", n: 3 },
    ] },
    fleet: {
      product: "diesel", median: o.median === undefined ? 9.4 : o.median, estimated: o.fleetEstimated ?? false,
      groups: o.median === null ? [] : [{ key: "g1", make: "Mercedes", model: "Sprinter", vehicleType: "van", size: 12, median: 10.2 }, { key: "g2", make: "Ford", model: "Transit", vehicleType: "van", size: 4, median: null }],
    },
    data: {
      objectionDeadline: o.objectionDeadline === undefined ? "2026-11-20" : o.objectionDeadline, noConsumption: o.noConsumption ?? 2, kmReadings: 3, kmPlanGapVehicles: 1, manualBound: 4,
      halves: [{ half: 1, state: "matches" }, { half: 2, state: "open" }],
    },
    decisions: [],
  } as unknown as MonthSummarySnapshot;
  const prevSummary = { ...summary, month: "2026-09", money: { ...summary.money, spentNet: 11000, violationNet: 600 }, fleet: { ...summary.fleet, median: 9.9 } } as MonthSummarySnapshot;
  const people = o.people ?? (violations ? [person({ title: o.name ?? "Иван Петров" })] : []);
  const model: SummaryScreenModel = {
    summary, note: o.note ?? "", signedBy: o.signedBy === undefined ? "Anna Weber" : o.signedBy,
    signedAt: o.signedAt ?? "2026-11-02T22:30:00.000Z", collected: o.collected ?? false, changedDecisions: o.changedDecisions ?? 0,
    people: { shown: people, hidden: o.hidden ?? [] },
    prevMissingNote: !(o.prev ?? true),
    columns: [
      { month: "2026-10", column: { kind: "snapshot", summary } },
      { month: "2026-09", column: o.prev === false ? { kind: "word", word: "closed_no_summary" } : { kind: "snapshot", summary: prevSummary } },
      { month: "2026-08", column: { kind: "word", word: "before_start" } },
    ],
    fleetPrev: new Map(o.prev === false ? [] : [["g1", 10.0]]),
    companyWide: o.companyWide ?? false,
    today: "2026-11-02",
  };
  return { locale: o.locale ?? "de", timezone: "Europe/Berlin", companyName: "Spedition Müller", monthLabel: monthLabel("2026-10", o.locale ?? "de"), model, report: o.report ?? null, ...(o.asOf ? { asOf: o.asOf } : {}) };
}

// ── Полный отчёт (блоки 8–9) ──────────────────────────────────────────────────

/** id вида uuid из номера: находки, люди и события образцов. */
export const uid = (n: number, prefix = "0") => `${prefix.padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Находка в том виде, в каком её читает экран (`FindingRow`). */
export function finding(over: Partial<FindingRow> = {}): FindingRow {
  return {
    id: uid(1, "f"), rule: "A6", severity: "soft", subject_kind: "transaction", transaction_id: uid(1, "7"),
    vehicle_id: uid(1, "e"), card_id: uid(1, "c"), period_from: "2026-10-01", period_to: "2026-10-15",
    details: { date: "2026-10-12", time: "04:25", from: "05:00", to: "19:00", liters: 46, product: "diesel" },
    status: "open", note: "", status_by: null, status_at: null,
    first_seen_at: "2026-10-16T08:00:00.000Z", last_seen_at: "2026-11-02T08:00:00.000Z", resolved_gone: false,
    ...over,
  } as FindingRow;
}

/** Событие журнала месяца. */
export function monthEvent(over: Partial<FuelAuditMonthEvent> = {}): FuelAuditMonthEvent {
  return {
    id: uid(1, "a"), organization_id: uid(1, "9"), month: "2026-10-01", kind: "closed", half: null, vehicle_id: null,
    reason_code: "manual", reason: "", details: {}, actor_id: uid(1, "b"), created_at: "2026-11-02T22:30:00.000Z",
    ...over,
  };
}

export const emptyDirectory = (): PeopleDirectory => ({ employees: new Map(), plates: new Map(), cards: new Map() });

/** Отчёт из готовых частей: тем же `buildSummaryReport`, что и письмо. */
export function reportOf(p: Partial<ReportInput> = {}): SummaryReport {
  return buildSummaryReport({
    findings: [], owners: new Map(), people: [], directory: emptyDirectory(), names: new Map(), events: [], ...p,
  });
}
