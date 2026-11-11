// src/lib/fuel-audit/month-summary.ts — снимок итога месяца аудита топлива: тип, разбор и чтение
// из журнала месяца. Чистая логика: без клиентов Supabase и Date.now().
// Снимок кладётся в `details.summary` события `closed` и хранит только числа и id.
import { normalizeStatus, type MonthKey, type MonthStatusKind } from "./month";
import { isUuid } from "./validate";
import type {
  FuelAuditFindingStatus, FuelAuditMonthEvent, FuelProduct, VehicleType,
} from "@/types/database";

export const SUMMARY_VERSION = 1;

/** Сколько предыдущих месяцев смотрит цепочка повторов. */
export const CHAIN_MONTHS = 5;

export type SummaryVerdict = "ok" | "wrong_vehicle" | "violation";

export type SummaryPerson = {
  key: string; // BlockOwner.key: "emp:<id>" | "card:<id>" | "cardnum:<n>" | "veh:<id>" | "other"
  kind: "person" | "card" | "vehicle" | "other";
  refId: string | null; // employeeId | cardId | vehicleId; null у cardnum и other
  cardNumber: string | null; // только карта вне реестра (cardnum:)
  cardIds: string[];
  vehicleIds: string[];
  violations: number;
  fills: number;
  liters: number; // только дизель и бензин, 2 знака
  netEur: number; // только заправки и карта-день, 2 знака
  streak: number; // ≥ 1: этот месяц и подряд идущие перед ним
  findingIds: string[];
};

export type SummaryHalfState = "matches" | "accepted" | "no_invoice_accepted" | "not_reconciled" | "open";

export type MonthSummarySnapshot = {
  v: typeof SUMMARY_VERSION;
  month: MonthKey;
  money: {
    spentNet: number;
    liveFills: number;
    unpricedFills: number;
    priceSource: "invoice" | "contract" | "mixed" | "none";
    violationNet: number;
    violationFills: number;
    violationLiters: number;
    /** Живые заправки нарушений без цены: в `violationNet` вошли нулём. */
    violationUnpricedFills: number;
    overNorm: { liters: number; vehicles: number; estimateEur: number | null; unpricedFindings: number };
  };
  counts: { violations: number; peopleWithViolations: number };
  prevMonthHadSnapshot: boolean;
  people: SummaryPerson[]; // все блоки с нарушениями: streak ↓, netEur ↓, key
  outcome: { ok: number; wrongVehicle: number; violation: number; byRule: { key: string; n: number }[] };
  fleet: {
    product: FuelProduct;
    median: number | null;
    estimated: boolean;
    groups: { key: string; make: string; model: string; vehicleType: VehicleType; size: number; median: number | null }[];
  };
  data: {
    objectionDeadline: string | null;
    noConsumption: number;
    kmReadings: number;
    kmPlanGapVehicles: number;
    manualBound: number;
    halves: { half: 1 | 2; state: SummaryHalfState }[];
  };
  decisions: { id: string; v: SummaryVerdict }[]; // решения замечаний месяца на момент закрытия
};

/** Месяцы перед `month`, от ближнего к дальнему: ("2026-01", 2) → ["2025-12", "2025-11"]. */
export function previousMonths(month: MonthKey, n: number): MonthKey[] {
  const [y, m] = month.split("-").map(Number);
  const out: MonthKey[] = [];
  for (let i = 1; i <= n; i++) {
    const idx = y * 12 + (m - 1) - i;
    out.push(`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`);
  }
  return out;
}

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isNumOrNull = (x: unknown) => x === null || isNum(x);
const isStrOrNull = (x: unknown) => x === null || typeof x === "string";
const allNum = (o: Record<string, unknown>, keys: string[]) => keys.every((k) => isNum(o[k]));
const allArr = (o: Record<string, unknown>, keys: string[]) => keys.every((k) => Array.isArray(o[k]));
const allStr = (o: Record<string, unknown>, keys: string[]) => keys.every((k) => typeof o[k] === "string");
/** id из снимка уходят в запросы `in("id", …)`: не uuid — ошибка базы при каждом показе месяца. */
const uuids = (x: unknown) => Array.isArray(x) && x.every(isUuid);
const VERDICTS = ["ok", "wrong_vehicle", "violation"];
const KINDS: readonly SummaryPerson["kind"][] = ["person", "card", "vehicle", "other"];
const HALF_STATES: readonly SummaryHalfState[] = ["matches", "accepted", "no_invoice_accepted", "not_reconciled", "open"];

const personOk = (p: unknown) =>
  isObj(p) && typeof p.key === "string" && KINDS.includes(p.kind as SummaryPerson["kind"])
  && (p.refId === null || isUuid(p.refId)) && isStrOrNull(p.cardNumber)
  && allNum(p, ["violations", "fills", "liters", "netEur", "streak"])
  && uuids(p.cardIds) && uuids(p.vehicleIds) && uuids(p.findingIds);
const decisionOk = (d: unknown) => isObj(d) && isUuid(d.id) && VERDICTS.includes(d.v as string);
const ruleOk = (r: unknown) => isObj(r) && typeof r.key === "string" && isNum(r.n);
const groupOk = (g: unknown) =>
  isObj(g) && allStr(g, ["key", "make", "model", "vehicleType"]) && isNum(g.size) && isNumOrNull(g.median);
const halfOk = (h: unknown) =>
  isObj(h) && (h.half === 1 || h.half === 2) && HALF_STATES.includes(h.state as SummaryHalfState);

/**
 * Снимок из журнала. Прошедший разбор читают дальше без повторных проверок — экран, письмо, PDF
 * и запросы справочника по id, — поэтому проверяем версию, все части, числа, перечисления, вид
 * каждого id и элементы массивов; не сошлось — null («закрыт без итога»). Поля, которых не было
 * в первых снимках, читаются с умолчанием: `money.violationUnpricedFills` → 0.
 */
export function parseSummary(raw: unknown): MonthSummarySnapshot | null {
  if (!isObj(raw) || raw.v !== SUMMARY_VERSION) return null;
  if (typeof raw.month !== "string" || typeof raw.prevMonthHadSnapshot !== "boolean") return null;
  const { money, counts, outcome, fleet, data } = raw;
  if (!isObj(money) || !isObj(counts) || !isObj(outcome) || !isObj(fleet) || !isObj(data)) return null;
  if (!allNum(money, ["spentNet", "liveFills", "unpricedFills", "violationNet", "violationFills", "violationLiters"])) return null;
  if (money.violationUnpricedFills !== undefined && !isNum(money.violationUnpricedFills)) return null;
  const over = money.overNorm;
  if (!isObj(over) || !allNum(over, ["liters", "vehicles", "unpricedFindings"])) return null;
  if (!isNumOrNull(over.estimateEur)) return null;
  if (!allNum(counts, ["violations", "peopleWithViolations"])) return null;
  if (!allNum(outcome, ["ok", "wrongVehicle", "violation"])) return null;
  if (typeof fleet.product !== "string" || !isNumOrNull(fleet.median) || typeof fleet.estimated !== "boolean") return null;
  if (!allNum(data, ["noConsumption", "kmReadings", "kmPlanGapVehicles", "manualBound"]) || !isStrOrNull(data.objectionDeadline)) return null;
  if (!allArr(raw, ["people", "decisions"]) || !Array.isArray(outcome.byRule)
    || !Array.isArray(fleet.groups) || !Array.isArray(data.halves)) return null;
  if (!(raw.people as unknown[]).every(personOk) || !(raw.decisions as unknown[]).every(decisionOk)
    || !outcome.byRule.every(ruleOk) || !fleet.groups.every(groupOk) || !data.halves.every(halfOk)) return null;
  const snapshot = raw as unknown as MonthSummarySnapshot;
  return { ...snapshot, money: { ...snapshot.money, violationUnpricedFills: snapshot.money.violationUnpricedFills ?? 0 } };
}

type JournalEvent = Pick<FuelAuditMonthEvent, "id" | "kind" | "actor_id" | "created_at" | "reason" | "details">;

export type SnapshotState =
  | { state: "never_closed" }
  | { state: "reopened" }
  | { state: "closed_no_summary" }
  | {
      state: "snapshot";
      summary: MonthSummarySnapshot;
      event: Pick<FuelAuditMonthEvent, "id" | "actor_id" | "created_at" | "reason" | "details">;
    };

/**
 * Последнее из `closed`/`reopened` решает. «Собранные» закрытия не пропускаем: они как раз несут
 * снимок. `closed` без валидного снимка — `closed_no_summary`; старый снимок до повторного
 * закрытия без итога не используется.
 */
export function snapshotState(events: readonly JournalEvent[]): SnapshotState {
  let last: JournalEvent | null = null;
  for (const e of events) {
    if (e.kind !== "closed" && e.kind !== "reopened") continue;
    if (!last || Date.parse(e.created_at) >= Date.parse(last.created_at)) last = e; // при равенстве — порядок прихода
  }
  if (!last) return { state: "never_closed" };
  if (last.kind === "reopened") return { state: "reopened" };
  const details = last.details as unknown;
  const summary = isObj(details) ? parseSummary(details.summary) : null;
  if (!summary) return { state: "closed_no_summary" };
  return {
    state: "snapshot",
    summary,
    event: { id: last.id, actor_id: last.actor_id, created_at: last.created_at, reason: last.reason, details: last.details },
  };
}

/**
 * Сколько решений по замечаниям изменилось после закрытия. Нет в снимке — считалось «открыто».
 * Ушедшие находки (`resolved_gone`) и находки, пропавшие из текущего списка, не считаем.
 */
export function decisionsChanged(
  summary: MonthSummarySnapshot,
  current: readonly { id: string; status: FuelAuditFindingStatus; resolved_gone: boolean }[],
): number {
  const was = new Map(summary.decisions.map((d) => [d.id, d.v as string]));
  let n = 0;
  for (const f of current) {
    if (f.resolved_gone) continue;
    if (normalizeStatus(f.status) !== (was.get(f.id) ?? "open")) n++;
  }
  return n;
}

export type ColumnWord = "running" | "reopened" | "closed_no_summary" | "before_start" | "empty";
export type MonthColumn = { kind: "snapshot"; summary: MonthSummarySnapshot } | { kind: "word"; word: ColumnWord };

/** Колонка месяца в сравнении: решает статус месяца, журнал лишь отдаёт снимок закрытому. */
export function monthColumn(status: MonthStatusKind, state: SnapshotState): MonthColumn {
  switch (status) {
    case "closed":
      return state.state === "snapshot"
        ? { kind: "snapshot", summary: state.summary }
        : { kind: "word", word: "closed_no_summary" };
    case "reopened":
      return { kind: "word", word: "reopened" };
    case "before_start":
      return { kind: "word", word: "before_start" };
    case "empty":
      return { kind: "word", word: "empty" };
    default: // running, waiting_invoice, in_work, ready
      return { kind: "word", word: "running" };
  }
}

/** Текущее минус прежнее, в сотых; без пары разницы нет. */
export function deltaOf(current: number | null, previous: number | null): number | null {
  if (current == null || previous == null) return null;
  return Math.round((current - previous) * 100) / 100;
}
