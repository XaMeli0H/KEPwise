// src/lib/fuel-audit/month-summary-build.ts — расчёт снимка итога месяца: деньги, нарушения,
// люди и повторы. Чистая логика: заправки, находки и снимки прошлых месяцев приходят
// параметрами, без клиентов Supabase и Date.now(). Результат замораживается в журнале месяца
// при закрытии (`details.summary`, см. month-summary.ts).
//
// Правила расчёта — решения плана:
//   • «нарушение» — находка с вердиктом `violation` и не `resolved_gone`;
//   • деньги и литры нарушений — по заправкам находок `transaction` и `card_period`
//     (как их находит `rowsOfFinding`); `vehicle_period` в евро и литры не идёт;
//   • литры — только дизель и бензин (AdBlue идёт в число заправок и в евро);
//   • суммы — в целых сотых, как в totals.ts.
import { isDocPriced, lineNet } from "./line-net";
import { rowsOfFinding } from "./finding-details";
import type { A9Kind } from "./a9-kind";
import { activeMarks, blockingHalves, normalizeStatus, type MonthKey } from "./month";
import { previousMonths, SUMMARY_VERSION, type MonthSummarySnapshot, type SummaryHalfState, type SummaryPerson, type SummaryVerdict } from "./month-summary";
import { summarize, type TotalsInput } from "./totals";
import type { AnalyticsVehicle } from "./analytics-query";
import { buildGroups, companyGroupKey, type GroupMember } from "./groups";
import { normalizeMakeModel } from "@/lib/fleet/make-normalize";
import { ruleNameKey, splitForMonth, type FindingRow } from "./findings-query";
import type { MonthView } from "./month-server";
import type { BlockOwner } from "./person-blocks";
import type { TransactionListRow } from "./query";
import type { FuelProduct } from "@/types/database";

/** Заправка в той части, что нужна итогу; строка `getTransactions` подходит без перекладывания. */
export type SummaryTx = Pick<
  TransactionListRow,
  | "id" | "employee_id" | "card_id" | "card_number_raw" | "occurred_local" | "employee" | "vehicle_id"
  | "liters" | "product" | "net_amount" | "voided_at" | "doc_statement_id" | "doc_net_amount" | "vehicle_override_id"
  // то, чего требует `summarize`
  | "pump_amount_gross" | "price_id" | "resolution" | "station_id" | "doc_gross_amount"
>;

/** Часть аналитики автопарка, нужная итогу. */
export type AnalyticsForSummary = {
  product: FuelProduct;
  medianConsumption: number | null;
  vehicles: readonly Pick<
    AnalyticsVehicle,
    "id" | "consumption" | "estimated" | "odoDoubt" | "groupKey" | "make" | "model" | "vehicleType" | "product"
  >[];
};

/**
 * Часть аналитики автопарка, нужная итогу: поля перечислены явно, лишнее в расчёт не идёт.
 * Общая для сборки под сессией (`month-summary-server.ts`) и засева демо
 * (`month-summary-seed-server.ts`) — один список полей на оба входа.
 */
export function analyticsForSummary(a: {
  product: FuelProduct;
  current: { medianConsumption: number | null };
  vehicles: readonly AnalyticsForSummary["vehicles"][number][];
}): AnalyticsForSummary {
  return {
    product: a.product,
    medianConsumption: a.current.medianConsumption,
    vehicles: a.vehicles.map((v) => ({
      id: v.id, consumption: v.consumption, estimated: v.estimated, odoDoubt: v.odoDoubt,
      groupKey: v.groupKey, make: v.make, model: v.model, vehicleType: v.vehicleType, product: v.product,
    })),
  };
}

/** Часть вида месяца, нужная итогу. */
export type ViewForSummary = Pick<MonthView, "input" | "summary" | "deadline">;

export type SummaryInput = {
  month: MonthKey;
  /** Находки ЭТОГО месяца, как их считает загрузчик. */
  findings: readonly FindingRow[];
  /** Заправки месяца, в том числе аннулированные. */
  txs: readonly SummaryTx[];
  /** `findingOwners(...)`: чей блок у каждой находки. */
  owners: ReadonlyMap<string, BlockOwner>;
  /** Предыдущий месяц (нужен только он); null или нет записи — снимка нет. */
  previous: ReadonlyMap<MonthKey, MonthSummarySnapshot | null>;
  analytics: AnalyticsForSummary;
  view: ViewForSummary;
  /**
   * Вид заправки A9 по журналу (`a9JournalFor`): у карты бывают спокойная и настоящая A9
   * сразу (№601, №602), и строки каждой — свои. Нет — все строки карты, как до 08.12.
   */
  a9KindOf?: (r: SummaryTx) => A9Kind;
};

const OTHER: BlockOwner = { kind: "other", key: "other" };

/** Целые сотые: суммы не дрейфуют на длинных списках. */
const hundredths = (n: number) => Math.round(n * 100);
const fromHundredths = (n: number) => n / 100;

const OUTCOME_RULES = 4;
const FLEET_GROUPS = 3;

const isFuelLiters = (p: FuelProduct) => p === "diesel" || p === "petrol";

type Acc = {
  owner: BlockOwner;
  findingIds: string[];
  cardIds: string[];
  vehicleIds: string[];
  txIds: Set<string>;
};

export function buildMonthSummary(input: SummaryInput): MonthSummarySnapshot {
  const { month, findings, txs } = input;
  const live = txs.filter((t) => !t.voided_at);
  const liveById = new Map(live.map((t) => [t.id, t]));

  // ── Деньги месяца ──────────────────────────────────────────────────────────
  const totals = summarize(live as TotalsInput[]);
  // Тот же признак, что у денег (`lineNet`): счёт без суммы строку не оценил.
  const docRows = live.filter(isDocPriced).length;
  const priceSource: MonthSummarySnapshot["money"]["priceSource"] =
    live.length === 0 ? "none" : docRows === live.length ? "invoice" : docRows === 0 ? "contract" : "mixed";

  // ── Нарушения ──────────────────────────────────────────────────────────────
  const violations = findings.filter((f) => !f.resolved_gone && normalizeStatus(f.status) === "violation");

  /** Живые заправки находки; машина за период евро и литров не несёт. */
  const fillsOf = (f: FindingRow): SummaryTx[] =>
    f.subject_kind === "transaction" || f.subject_kind === "card_period" ? rowsOfFinding(f, live, input.a9KindOf) : [];

  const violationTx = new Set<string>();
  const blocks = new Map<string, Acc>();
  for (const f of violations) {
    const fills = fillsOf(f);
    for (const t of fills) violationTx.add(t.id);

    const owner = input.owners.get(f.id) ?? OTHER;
    const acc = blocks.get(owner.key) ?? { owner, findingIds: [], cardIds: [], vehicleIds: [], txIds: new Set<string>() };
    acc.findingIds.push(f.id);
    if (f.card_id && !acc.cardIds.includes(f.card_id)) acc.cardIds.push(f.card_id);
    if (f.vehicle_id && !acc.vehicleIds.includes(f.vehicle_id)) acc.vehicleIds.push(f.vehicle_id);
    for (const t of fills) acc.txIds.add(t.id);
    blocks.set(owner.key, acc);
  }

  /** Евро и литры набора заправок: нетто из `lineNet`, литры — только дизель и бензин. */
  const moneyOf = (ids: Iterable<string>) => {
    let net = 0;
    let liters = 0;
    let fills = 0;
    let unpriced = 0;
    for (const id of ids) {
      const t = liveById.get(id);
      if (!t) continue;
      fills += 1;
      const lineEur = lineNet(t);
      // Без цены строка идёт в евро нулём — и считается, чтобы ноль не выглядел точной суммой.
      if (lineEur == null) unpriced += 1;
      net += hundredths(lineEur ?? 0);
      if (isFuelLiters(t.product)) liters += hundredths(t.liters);
    }
    return { net: fromHundredths(net), liters: fromHundredths(liters), fills, unpriced };
  };
  const violationMoney = moneyOf(violationTx);

  // ── Перерасход (правило N) ────────────────────────────────────────────────
  // Средняя цена продукта — нетто живых заправок с ценой ÷ их литры.
  const priced = new Map<FuelProduct, { net: number; liters: number }>();
  for (const t of live) {
    const net = lineNet(t);
    if (net == null) continue;
    const acc = priced.get(t.product) ?? { net: 0, liters: 0 };
    acc.net += net;
    acc.liters += t.liters;
    priced.set(t.product, acc);
  }
  const avgPrice = (p: unknown): number | null => {
    const acc = typeof p === "string" ? priced.get(p as FuelProduct) : undefined;
    return acc && acc.liters > 0 ? acc.net / acc.liters : null;
  };

  let overLiters = 0;
  let overEur = 0;
  let overPriced = 0;
  let overUnpriced = 0;
  const overVehicles = new Set<string>();
  for (const f of violations) {
    if (f.rule !== "N") continue;
    // Только дизель и бензин: у электромобиля «литры» находки — киловатт-часы, у AdBlue — не
    // топливо. Складывать их с литрами нельзя, а отдельного счёта у них пока нет (решение
    // владельца 12.11: электромобили не считаем — пропускаем). Находка без продукта в
    // `details` идёт как раньше: её цена не найдётся, и она попадёт в «без цены».
    const product = f.details?.product;
    if (typeof product === "string" && !isFuelLiters(product as FuelProduct)) continue;
    // null и пусто дают 0, а не NaN: находка без литров сверх нормы в итог не идёт совсем.
    const liters = Number(f.details?.overLiters);
    if (!Number.isFinite(liters) || liters <= 0) continue;
    overLiters += hundredths(liters);
    if (f.vehicle_id) overVehicles.add(f.vehicle_id);
    const price = avgPrice(f.details?.product);
    if (price == null) { overUnpriced += 1; continue; }
    overPriced += 1;
    overEur += liters * price;
  }

  // ── Люди и повторы ─────────────────────────────────────────────────────────
  // Серия — сохранённая серия блока в снимке ПРЕДЫДУЩЕГО месяца плюс один; без снимка или без блока — 1.
  // Без предела: достаточно одного прошлого снимка, цепочку не обходим.
  const prevSnap = input.previous.get(previousMonths(month, 1)[0]) ?? null;
  const streakOf = (key: string): number => {
    const before = prevSnap?.people.find((p) => p.key === key);
    return before ? before.streak + 1 : 1;
  };

  const people: SummaryPerson[] = [...blocks.values()].map((b) => {
    const m = moneyOf(b.txIds);
    const o = b.owner;
    return {
      key: o.key,
      kind: o.kind,
      refId: o.kind === "person" ? o.employeeId : o.kind === "card" ? o.cardId : o.kind === "vehicle" ? o.vehicleId : null,
      cardNumber: o.kind === "card" && o.cardId === null ? o.number : null,
      cardIds: b.cardIds,
      vehicleIds: b.vehicleIds,
      violations: b.findingIds.length,
      fills: m.fills,
      liters: m.liters,
      netEur: m.net,
      streak: streakOf(o.key),
      findingIds: b.findingIds,
    };
  }).sort((a, b) => b.streak - a.streak || b.netEur - a.netEur || a.key.localeCompare(b.key));

  const decisions = findings
    .filter((f) => !f.resolved_gone)
    .map((f) => ({ id: f.id, v: normalizeStatus(f.status) }))
    .filter((d): d is { id: string; v: SummaryVerdict } => d.v !== "open");

  // ── Чем кончился аудит ─────────────────────────────────────────────────────
  // Все решённые находки месяца, кроме ушедших: решения по замечаниям и по «заправкам без
  // привязки» (A9), иначе нарушений тут было бы меньше, чем в деньгах на том же экране.
  const split = splitForMonth(findings, null);
  const decidedAll = [...split.decided, ...split.bindingDecided];
  const outcome: MonthSummarySnapshot["outcome"] = { ok: 0, wrongVehicle: 0, violation: 0, byRule: [] };
  const ruleCounts = new Map<string, number>();
  for (const f of decidedAll) {
    const v = normalizeStatus(f.status);
    if (v === "ok") outcome.ok += 1;
    else if (v === "wrong_vehicle") outcome.wrongVehicle += 1;
    else if (v === "violation") outcome.violation += 1;
    const key = ruleNameKey(f);
    ruleCounts.set(key, (ruleCounts.get(key) ?? 0) + 1);
  }
  const ranked = [...ruleCounts].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  outcome.byRule = ranked.slice(0, OUTCOME_RULES);
  const rest = ranked.slice(OUTCOME_RULES).reduce((a, r) => a + r.n, 0);
  if (rest > 0) outcome.byRule.push({ key: "other", n: rest });

  // ── Расход парка ───────────────────────────────────────────────────────────
  // Учтённая машина — как `counted` в analytics-groups.tsx: расход больше 0, одометр без сомнений.
  // Итог — по всей компании, поэтому и группы общие: ключ группы сравнения без локации
  // (`companyGroupKey`), как «Аналитика» сводит депо в полосы модели. Иначе две «Sprinter» из двух
  // депо стояли бы двумя строками с разными медианами под подписью «по всей компании».
  // Три самые большие группы выбираются ПОСЛЕ слияния.
  const counted = input.analytics.vehicles.filter((v) => !v.odoDoubt && typeof v.consumption === "number" && v.consumption > 0);
  const members: GroupMember[] = counted
    .filter((v) => v.groupKey)
    .map((v) => ({ vehicleId: v.id, key: companyGroupKey(v.groupKey as string), consumption: v.consumption as number }));
  const fleetGroups = [...buildGroups(members).values()]
    .sort((a, b) => b.size - a.size || a.key.localeCompare(b.key))
    .slice(0, FLEET_GROUPS)
    .map((g) => {
      const first = counted.find((v) => v.groupKey && companyGroupKey(v.groupKey) === g.key)!;
      // Марка и модель — в принятом виде, тем же правилом, что у ключа и у полос «Аналитики».
      const { make, model } = normalizeMakeModel(first.make, first.model);
      return { key: g.key, make, model, vehicleType: first.vehicleType, size: g.size, median: g.median };
    });

  // ── Данные и хвосты ────────────────────────────────────────────────────────
  const liveK = findings.filter((f) => f.rule === "K" && !f.resolved_gone);
  const reasonOf = (f: FindingRow) => f.details?.reason;
  const gapVehicles = new Set(liveK.filter((f) => reasonOf(f) === "plan_gaps" && f.vehicle_id).map((f) => f.vehicle_id as string));
  const { input: mi } = input.view;
  const marks = activeMarks(mi.events);
  const blocking = new Set(blockingHalves(mi, marks).map((h) => h.half));
  const halves = mi.halves.map((h): { half: 1 | 2; state: SummaryHalfState } => {
    if (!mi.reconcile) return { half: h.half, state: "not_reconciled" };
    if (h.hasInvoice && h.matches) return { half: h.half, state: "matches" };
    // Не держит шаг 1 и счёт не сходится — значит, принятие действует; вид решает его снимок.
    if (!blocking.has(h.half)) {
      return { half: h.half, state: marks.acceptedHalves.get(h.half)?.details?.no_invoice === true ? "no_invoice_accepted" : "accepted" };
    }
    return { half: h.half, state: "open" };
  });

  return {
    v: SUMMARY_VERSION,
    month,
    money: {
      spentNet: totals.netAmount,
      liveFills: totals.count,
      unpricedFills: totals.unpriced,
      priceSource,
      violationNet: violationMoney.net,
      violationFills: violationMoney.fills,
      violationLiters: violationMoney.liters,
      violationUnpricedFills: violationMoney.unpriced,
      overNorm: {
        liters: fromHundredths(overLiters),
        vehicles: overVehicles.size,
        estimateEur: overPriced > 0 ? fromHundredths(hundredths(overEur)) : null,
        unpricedFindings: overUnpriced,
      },
    },
    counts: {
      violations: violations.length,
      peopleWithViolations: people.filter((p) => p.kind === "person").length,
    },
    prevMonthHadSnapshot: prevSnap != null,
    people,
    outcome,
    fleet: {
      product: input.analytics.product,
      median: input.analytics.medianConsumption,
      estimated: counted.some((v) => v.estimated),
      groups: fleetGroups,
    },
    data: {
      objectionDeadline: input.view.deadline,
      noConsumption: input.view.summary.noConsumption,
      kmReadings: liveK.filter((f) => reasonOf(f) === "readings").length,
      kmPlanGapVehicles: gapVehicles.size,
      manualBound: live.filter((t) => t.vehicle_override_id != null).length,
      halves,
    },
    decisions,
  };
}
