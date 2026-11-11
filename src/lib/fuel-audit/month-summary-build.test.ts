import { describe, expect, it } from "vitest";
import { buildMonthSummary, type SummaryInput, type SummaryTx } from "./month-summary-build";
import { SUMMARY_VERSION, type MonthSummarySnapshot, type SummaryPerson } from "./month-summary";
import type { BlockOwner } from "./person-blocks";
import type { FindingRow } from "./findings-query";

const MONTH = "2026-10";

function tx(o: Partial<SummaryTx> & { id: string }): SummaryTx {
  return {
    employee_id: null, card_id: "c1", card_number_raw: "7001", occurred_local: "2026-10-05T10:00",
    employee: null, vehicle_id: "v1", liters: 0, product: "diesel", net_amount: null, voided_at: null,
    doc_statement_id: null, doc_net_amount: null, vehicle_override_id: null,
    pump_amount_gross: 0, price_id: null, resolution: "resolved", station_id: "s1", doc_gross_amount: null,
    ...o,
  };
}

// A = 100,10 € / 40 л, B = 50,05 € / 20 л, V — аннулирована, U — без цены, D — AdBlue.
const A = tx({ id: "A", liters: 40, net_amount: 100.1, price_id: "p1" });
const B = tx({ id: "B", liters: 20, net_amount: 50.05, price_id: "p1", occurred_local: "2026-10-06T10:00" });
const V = tx({ id: "V", liters: 10, net_amount: 999, price_id: "p1", voided_at: "2026-10-07T00:00:00Z" });
const U = tx({ id: "U", liters: 30, net_amount: null, price_id: null });
const D = tx({ id: "D", liters: 5, net_amount: 10, price_id: "p2", product: "adblue", card_id: "c2", card_number_raw: "7002" });

type Subject = { tx?: string; card?: string; vehicle?: string };
function viol(
  id: string, kind: FindingRow["subject_kind"], s: Subject,
  o: { rule?: string; details?: FindingRow["details"]; status?: FindingRow["status"]; gone?: boolean } = {},
): FindingRow {
  return {
    id, rule: o.rule ?? "A1", severity: "hard", subject_kind: kind,
    transaction_id: s.tx ?? null, vehicle_id: s.vehicle ?? null, card_id: s.card ?? null,
    period_from: kind === "transaction" ? null : "2026-10-01", period_to: kind === "transaction" ? null : "2026-10-31",
    details: o.details ?? {}, status: o.status ?? "violation", note: "", status_by: null, status_at: null,
    first_seen_at: "2026-10-10T00:00:00Z", last_seen_at: "2026-10-10T00:00:00Z", resolved_gone: o.gone ?? false,
  };
}

const person = (id: string): BlockOwner => ({ kind: "person", key: `emp:${id}`, employeeId: id, name: null });
const owner = (...pairs: [string, BlockOwner][]) => new Map(pairs);

function input(o: Partial<SummaryInput> = {}): SummaryInput {
  return {
    month: MONTH, findings: [], txs: [], owners: new Map(), previous: new Map(),
    analytics: { product: "diesel", medianConsumption: null, vehicles: [] },
    view: {} as SummaryInput["view"],
    ...o,
  };
}

function snap(people: SummaryPerson[]): MonthSummarySnapshot {
  return { ...buildMonthSummary(input()), people };
}
function p(key: string): SummaryPerson {
  return {
    key, kind: "person", refId: key.slice(4), cardNumber: null, cardIds: [], vehicleIds: [],
    violations: 1, fills: 1, liters: 0, netEur: 0, streak: 1, findingIds: [],
  };
}

function expectFinite(x: unknown, path = "$"): void {
  if (typeof x === "number") expect(Number.isFinite(x), path).toBe(true);
  else if (Array.isArray(x)) x.forEach((v, i) => expectFinite(v, `${path}[${i}]`));
  else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) expectFinite(v, `${path}.${k}`);
}

describe("buildMonthSummary — деньги", () => {
  it("потрачено — живые заправки, аннулированные и без цены отдельно", () => {
    const s = buildMonthSummary(input({ txs: [A, B, V, U] }));
    expect(s.v).toBe(SUMMARY_VERSION);
    expect(s.month).toBe(MONTH);
    expect(s.money.spentNet).toBe(150.15);
    expect(s.money.liveFills).toBe(3);
    expect(s.money.unpricedFills).toBe(1);
    expect(s.money.priceSource).toBe("contract");
  });

  it("источник цены: счёт у всех живых — invoice, у части — mixed, живых нет — none", () => {
    const inv = (t: SummaryTx) => ({ ...t, doc_statement_id: "st1", doc_net_amount: 7 });
    expect(buildMonthSummary(input({ txs: [inv(A), inv(B), V] })).money.priceSource).toBe("invoice");
    expect(buildMonthSummary(input({ txs: [inv(A), B] })).money.priceSource).toBe("mixed");
    expect(buildMonthSummary(input({ txs: [V] })).money.priceSource).toBe("none");
  });

  it("заправка под двумя нарушениями считается один раз, машина за период евро не несёт", () => {
    const f = [
      viol("f1", "transaction", { tx: "A" }),
      viol("f2", "card_period", { card: "c1" }),
      viol("f3", "vehicle_period", { vehicle: "v1" }),
    ];
    const s = buildMonthSummary(input({ txs: [A, B], findings: f }));
    expect(s.money.violationNet).toBe(150.15);
    expect(s.money.violationFills).toBe(2);
    expect(s.money.violationLiters).toBe(60);
    expect(s.counts.violations).toBe(3);
  });

  it("одно нарушение по машине за период — евро и литров нет", () => {
    const s = buildMonthSummary(input({ txs: [A, B], findings: [viol("f3", "vehicle_period", { vehicle: "v1" })] }));
    expect(s.money).toMatchObject({ violationNet: 0, violationFills: 0, violationLiters: 0 });
    expect(s.counts.violations).toBe(1);
  });

  it("не нарушение и ушедшая находка не считаются", () => {
    const f = [
      viol("f1", "transaction", { tx: "A" }, { status: "ok" }),
      viol("f2", "transaction", { tx: "B" }, { gone: true }),
      viol("f3", "transaction", { tx: "U" }, { status: "open" }),
    ];
    const s = buildMonthSummary(input({ txs: [A, B, U], findings: f }));
    expect(s.counts.violations).toBe(0);
    expect(s.money.violationNet).toBe(0);
  });

  it("находка по аннулированной заправке денег не несёт", () => {
    const s = buildMonthSummary(input({ txs: [V], findings: [viol("f1", "transaction", { tx: "V" })] }));
    expect(s.money.violationNet).toBe(0);
    expect(s.money.violationFills).toBe(0);
    expect(s.counts.violations).toBe(1);
  });

  it("литры нарушений — только дизель и бензин", () => {
    const s = buildMonthSummary(input({
      txs: [A, D],
      findings: [viol("f1", "transaction", { tx: "A" }), viol("f2", "transaction", { tx: "D" })],
    }));
    expect(s.money.violationFills).toBe(2);
    expect(s.money.violationNet).toBe(110.1);
    expect(s.money.violationLiters).toBe(40);
  });

  it("перерасход: литры сверх нормы × средняя цена продукта; нет цены — прочерк", () => {
    const E = tx({ id: "E", product: "diesel", liters: 100, net_amount: 150, price_id: "p1" });
    const n = viol("n1", "vehicle_period", { vehicle: "v1" }, { rule: "N", details: { overLiters: 12.5, product: "diesel" } });
    expect(buildMonthSummary(input({ txs: [E], findings: [n] })).money.overNorm)
      .toEqual({ liters: 12.5, vehicles: 1, estimateEur: 18.75, unpricedFindings: 0 });
    expect(buildMonthSummary(input({ txs: [], findings: [n] })).money.overNorm)
      .toEqual({ liters: 12.5, vehicles: 1, estimateEur: null, unpricedFindings: 1 });
  });

  it("перерасход: с ценой и без — оценка по тем, у кого цена есть; машины считаются разными", () => {
    const E = tx({ id: "E", product: "diesel", liters: 100, net_amount: 150, price_id: "p1" });
    const a = viol("n1", "vehicle_period", { vehicle: "v1" }, { rule: "N", details: { overLiters: 10, product: "diesel" } });
    const b = viol("n2", "vehicle_period", { vehicle: "v2" }, { rule: "N", details: { overLiters: 4, product: "petrol" } });
    const c = viol("n3", "vehicle_period", { vehicle: "v1" }, { rule: "N", details: { overLiters: 1, product: "diesel" }, status: "ok" });
    expect(buildMonthSummary(input({ txs: [E], findings: [a, b, c] })).money.overNorm)
      .toEqual({ liters: 14, vehicles: 2, estimateEur: 15, unpricedFindings: 1 });
  });
});

describe("buildMonthSummary — люди и повторы", () => {
  it("повтор: цепочка подряд идущих месяцев со снимком и нарушением блока", () => {
    const prev = new Map<string, MonthSummarySnapshot | null>([
      ["2026-09", snap([p("emp:a"), p("emp:b")])], ["2026-08", snap([p("emp:a")])], ["2026-07", snap([])],
    ]);
    const s = buildMonthSummary(input({
      txs: [A], findings: [viol("f1", "transaction", { tx: "A" })], owners: owner(["f1", person("a")]), previous: prev,
    }));
    expect(s.people[0]).toMatchObject({ key: "emp:a", kind: "person", refId: "a", streak: 3, violations: 1, fills: 1, netEur: 100.1, liters: 40 });
    expect(s.prevMonthHadSnapshot).toBe(true);
  });

  it("цепочка обрывается на месяце без снимка", () => {
    const prev = new Map<string, MonthSummarySnapshot | null>([
      ["2026-09", snap([p("emp:a")])], ["2026-08", null], ["2026-07", snap([p("emp:a")])],
    ]);
    const s = buildMonthSummary(input({
      findings: [viol("f1", "transaction", { tx: "A" })], owners: owner(["f1", person("a")]), previous: prev,
    }));
    expect(s.people[0].streak).toBe(2);
  });

  it("прошлого снимка нет — цепочки нет, и это записано", () => {
    const s = buildMonthSummary(input({
      findings: [viol("f1", "transaction", { tx: "A" })], owners: owner(["f1", person("a")]),
      previous: new Map([["2026-09", null]]),
    }));
    expect(s.people[0].streak).toBe(1);
    expect(s.prevMonthHadSnapshot).toBe(false);
  });

  it("порядок людей: повторы, затем сумма; peopleWithViolations — только блоки-люди", () => {
    const ta = tx({ id: "ta", liters: 10, net_amount: 10, price_id: "p1" });
    const tb = tx({ id: "tb", liters: 90, net_amount: 90, price_id: "p1" });
    const tc = tx({ id: "tc", liters: 5, net_amount: 5, price_id: "p1" });
    const card: BlockOwner = { kind: "card", key: "card:c", cardId: "c", number: "7009" };
    const s = buildMonthSummary(input({
      txs: [ta, tb, tc],
      findings: [viol("fb", "transaction", { tx: "tb" }), viol("fc", "transaction", { tx: "tc" }), viol("fa", "transaction", { tx: "ta" })],
      owners: owner(["fa", person("a")], ["fb", person("b")], ["fc", card]),
      previous: new Map([["2026-09", snap([p("emp:a")])]]),
    }));
    expect(s.people.map((x) => x.key)).toEqual(["emp:a", "emp:b", "card:c"]);
    expect(s.people.map((x) => [x.streak, x.netEur])).toEqual([[2, 10], [1, 90], [1, 5]]);
    expect(s.people[2]).toMatchObject({ kind: "card", refId: "c", cardNumber: null });
    expect(s.counts).toEqual({ violations: 3, peopleWithViolations: 2 });
  });

  it("блок: несколько замечаний, заправка под двумя считается один раз", () => {
    const f = [
      viol("f1", "transaction", { tx: "A", card: "c1", vehicle: "v1" }),
      viol("f2", "card_period", { card: "c1" }),
      viol("f3", "vehicle_period", { vehicle: "v2" }),
    ];
    const s = buildMonthSummary(input({
      txs: [A, B], findings: f, owners: owner(["f1", person("a")], ["f2", person("a")], ["f3", person("a")]),
    }));
    expect(s.people).toHaveLength(1);
    expect(s.people[0]).toMatchObject({
      violations: 3, fills: 2, netEur: 150.15, liters: 60, findingIds: ["f1", "f2", "f3"],
      cardIds: ["c1"], vehicleIds: ["v1", "v2"],
    });
  });

  it("карта вне реестра: номер в блоке, id нет", () => {
    const o: BlockOwner = { kind: "card", key: "cardnum:7001", cardId: null, number: "7001" };
    const s = buildMonthSummary(input({ txs: [A], findings: [viol("f1", "transaction", { tx: "A" })], owners: owner(["f1", o]) }));
    expect(s.people[0]).toMatchObject({ kind: "card", refId: null, cardNumber: "7001" });
  });

  it("находка без владельца — блок «other»", () => {
    const s = buildMonthSummary(input({ findings: [viol("f1", "transaction", { tx: "A" })] }));
    expect(s.people[0]).toMatchObject({ key: "other", kind: "other", refId: null });
  });
});

describe("buildMonthSummary — решения и пустой месяц", () => {
  it("решения: все не-открытые, ушедшие не входят, старые статусы читаются как ok", () => {
    const f = [
      viol("f1", "transaction", { tx: "A" }, { status: "checked" }),
      viol("f2", "transaction", { tx: "A" }, { status: "wrong_vehicle" }),
      viol("f3", "transaction", { tx: "A" }, { status: "open" }),
      viol("f4", "transaction", { tx: "A" }, { status: "violation", gone: true }),
      viol("f5", "transaction", { tx: "A" }, { status: "violation" }),
    ];
    const s = buildMonthSummary(input({ txs: [A], findings: f }));
    expect(s.decisions).toEqual([{ id: "f1", v: "ok" }, { id: "f2", v: "wrong_vehicle" }, { id: "f5", v: "violation" }]);
  });

  it("заглушки частей Task 4", () => {
    const s = buildMonthSummary(input({ analytics: { product: "petrol", medianConsumption: 7, vehicles: [] } }));
    expect(s.outcome).toEqual({ ok: 0, wrongVehicle: 0, violation: 0, byRule: [] });
    expect(s.fleet).toEqual({ product: "petrol", median: null, estimated: false, groups: [] });
    expect(s.data).toEqual({ objectionDeadline: null, noConsumption: 0, kmReadings: 0, kmPlanGapVehicles: 0, manualBound: 0, halves: [] });
  });

  it("пустой месяц: нули, null у оценки, без NaN", () => {
    const s = buildMonthSummary(input({ txs: [], findings: [] }));
    expect(s.money).toMatchObject({ spentNet: 0, liveFills: 0, unpricedFills: 0, priceSource: "none", violationNet: 0, violationFills: 0, violationLiters: 0 });
    expect(s.money.overNorm).toEqual({ liters: 0, vehicles: 0, estimateEur: null, unpricedFindings: 0 });
    expect(s.counts).toEqual({ violations: 0, peopleWithViolations: 0 });
    expect(s.prevMonthHadSnapshot).toBe(false);
    expect(s.people).toEqual([]);
    expect(s.decisions).toEqual([]);
    expectFinite(s);
  });

  it("непустой месяц: все числа конечные", () => {
    const f = [viol("f1", "transaction", { tx: "A" }), viol("n1", "vehicle_period", { vehicle: "v1" }, { rule: "N", details: { overLiters: 3, product: "diesel" } })];
    expectFinite(buildMonthSummary(input({ txs: [A, B, V, U, D], findings: f, owners: owner(["f1", person("a")]) })));
  });
});
