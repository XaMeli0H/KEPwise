import { describe, expect, it } from "vitest";
import { analyticsForSummary, buildMonthSummary, type AnalyticsForSummary, type SummaryInput, type SummaryTx } from "./month-summary-build";

type AnalyticsForSummaryVehicle = AnalyticsForSummary["vehicles"][number];
import { parseSummary, SUMMARY_VERSION, type MonthSummarySnapshot, type SummaryPerson } from "./month-summary";
import { ruleNameKey } from "./findings-query";
import type { HalfState } from "./month";
import type { FuelAuditMonthEvent } from "@/types/database";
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

const half = (n: 1 | 2, o: Partial<HalfState> = {}): HalfState =>
  ({ half: n, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: null, ...o });
const evt = (kind: FuelAuditMonthEvent["kind"], h: 1 | 2, details: FuelAuditMonthEvent["details"], at = "2026-11-02T10:00:00Z"): FuelAuditMonthEvent =>
  ({ id: `e${h}${kind}`, organization_id: "o", month: MONTH, kind, half: h, vehicle_id: null, reason_code: "", reason: "", details, actor_id: null, created_at: at });

function view(o: { halves?: [HalfState, HalfState]; events?: FuelAuditMonthEvent[]; reconcile?: boolean; deadline?: string | null; noConsumption?: number } = {}): SummaryInput["view"] {
  return {
    input: {
      month: MONTH, today: "2026-11-10", auditStart: "2026-01", reconcile: o.reconcile ?? true,
      events: o.events ?? [], halves: o.halves ?? [half(1), half(2)], txCount: 0, findings: [], vehicles: [],
    },
    summary: { step1: 0, step2: 0, step3: 0, step4: 0, left: 0, lateSoft: 0, noConsumption: o.noConsumption ?? 0, waitingInvoice: false },
    deadline: o.deadline ?? null,
  };
}

type AV = AnalyticsForSummaryVehicle;
const veh = (id: string, o: Partial<AV> = {}): AV => ({
  id, consumption: 10, estimated: false, odoDoubt: false, groupKey: "g1", make: "MB", model: "Sprinter", vehicleType: "van", product: "diesel", ...o,
});

function input(o: Partial<SummaryInput> = {}): SummaryInput {
  return {
    month: MONTH, findings: [], txs: [], owners: new Map(), previous: new Map(),
    analytics: { product: "diesel", medianConsumption: null, vehicles: [] },
    view: view(),
    ...o,
  };
}

function snap(people: SummaryPerson[]): MonthSummarySnapshot {
  return { ...buildMonthSummary(input()), people };
}
function p(key: string, streak = 1): SummaryPerson {
  return {
    key, kind: "person", refId: key.slice(4), cardNumber: null, cardIds: [], vehicleIds: [],
    violations: 1, fills: 1, liters: 0, netEur: 0, streak, findingIds: [],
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

  it("заправки нарушений без цены считаются отдельно: в евро они нулём", () => {
    const f = [viol("f1", "transaction", { tx: "A" }), viol("f2", "transaction", { tx: "U" }), viol("f3", "transaction", { tx: "V" })];
    const s = buildMonthSummary(input({ txs: [A, U, V], findings: f }));
    expect(s.money.violationNet).toBe(100.1);
    expect(s.money.violationFills).toBe(2);
    expect(s.money.violationUnpricedFills).toBe(1);
    expect(buildMonthSummary(input({ txs: [A], findings: [f[0]] })).money.violationUnpricedFills).toBe(0);
    // Цена у заправки без нарушения сюда не идёт.
    expect(buildMonthSummary(input({ txs: [A, U], findings: [f[0]] })).money.violationUnpricedFills).toBe(0);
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

  it("перерасход: источник цены считается по тому же признаку, что деньги (счёт без суммы — не счёт)", () => {
    const withDoc = { ...A, doc_statement_id: "st1", doc_net_amount: 7 };
    const docNoSum = { ...B, doc_statement_id: "st1", doc_net_amount: null };
    expect(buildMonthSummary(input({ txs: [withDoc, docNoSum] })).money.priceSource).toBe("mixed");
    expect(buildMonthSummary(input({ txs: [docNoSum] })).money.priceSource).toBe("contract");
  });

  it("перерасход: overLiters не число или не больше 0 — находка пропускается целиком", () => {
    const E = tx({ id: "E", product: "diesel", liters: 100, net_amount: 150, price_id: "p1" });
    const bad = (id: string, v: unknown) =>
      viol(id, "vehicle_period", { vehicle: id }, { rule: "N", details: { overLiters: v, product: "diesel" } as FindingRow["details"] });
    const f = [bad("a", null), bad("b", 0), bad("c", -3), bad("d", "x"), viol("e", "vehicle_period", { vehicle: "e" }, { rule: "N", details: { product: "diesel" } })];
    expect(buildMonthSummary(input({ txs: [E], findings: f })).money.overNorm)
      .toEqual({ liters: 0, vehicles: 0, estimateEur: null, unpricedFindings: 0 });
  });

  it("перерасход: с ценой и без — оценка по тем, у кого цена есть; машины считаются разными", () => {
    const E = tx({ id: "E", product: "diesel", liters: 100, net_amount: 150, price_id: "p1" });
    const a = viol("n1", "vehicle_period", { vehicle: "v1" }, { rule: "N", details: { overLiters: 10, product: "diesel" } });
    const b = viol("n2", "vehicle_period", { vehicle: "v2" }, { rule: "N", details: { overLiters: 4, product: "petrol" } });
    const c = viol("n3", "vehicle_period", { vehicle: "v1" }, { rule: "N", details: { overLiters: 1, product: "diesel" }, status: "ok" });
    expect(buildMonthSummary(input({ txs: [E], findings: [a, b, c] })).money.overNorm)
      .toEqual({ liters: 14, vehicles: 2, estimateEur: 15, unpricedFindings: 1 });
  });

  it("перерасход: электромобиль в оценку не входит — кВт·ч с литрами не складываем (решение владельца 12.11)", () => {
    const E = tx({ id: "E", product: "diesel", liters: 100, net_amount: 150, price_id: "p1" });
    const K = tx({ id: "K", product: "electric", liters: 400, net_amount: 200, price_id: "p2" });
    const diesel = viol("n1", "vehicle_period", { vehicle: "v1" }, { rule: "N", details: { overLiters: 10, product: "diesel" } });
    const ev = viol("n2", "vehicle_period", { vehicle: "v2" }, { rule: "N", details: { overLiters: 80, product: "electric" } });
    const adblue = viol("n3", "vehicle_period", { vehicle: "v3" }, { rule: "N", details: { overLiters: 5, product: "adblue" } });
    // Только дизель: ни литров, ни машины, ни «без цены» от электромобиля и AdBlue.
    expect(buildMonthSummary(input({ txs: [E, K], findings: [diesel, ev, adblue] })).money.overNorm)
      .toEqual({ liters: 10, vehicles: 1, estimateEur: 15, unpricedFindings: 0 });
    // Один электромобиль — «находок о перерасходе нет», а не оценка в киловатт-часах.
    expect(buildMonthSummary(input({ txs: [E, K], findings: [ev] })).money.overNorm)
      .toEqual({ liters: 0, vehicles: 0, estimateEur: null, unpricedFindings: 0 });
  });
});

describe("buildMonthSummary — люди и повторы", () => {
  it("повтор: серия = сохранённая серия прошлого месяца + 1 (цепочка 1 → 2 → 3)", () => {
    const run = (streak: number | null) => buildMonthSummary(input({
      txs: [A], findings: [viol("f1", "transaction", { tx: "A" })], owners: owner(["f1", person("a")]),
      previous: new Map([["2026-09", streak == null ? snap([]) : snap([p("emp:a", streak)])]]),
    })).people[0];
    expect(run(null).streak).toBe(1);
    const second = run(1);
    expect(second).toMatchObject({ key: "emp:a", kind: "person", refId: "a", streak: 2, violations: 1, fills: 1, netEur: 100.1, liters: 40 });
    expect(run(second.streak).streak).toBe(3);
  });

  it("серия не ограничена: сохранённые 9 дают 10", () => {
    const s = buildMonthSummary(input({
      findings: [viol("f1", "transaction", { tx: "A" })], owners: owner(["f1", person("a")]),
      previous: new Map([["2026-09", snap([p("emp:a", 9)])]]),
    }));
    expect(s.people[0].streak).toBe(10);
    expect(s.prevMonthHadSnapshot).toBe(true);
  });

  it("предыдущий месяц есть, но блока в нём нет — серия начинается с 1", () => {
    const s = buildMonthSummary(input({
      findings: [viol("f1", "transaction", { tx: "A" })], owners: owner(["f1", person("a")]),
      previous: new Map([["2026-09", snap([p("emp:b", 4)])], ["2026-08", snap([p("emp:a", 3)])]]),
    }));
    expect(s.people[0].streak).toBe(1);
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

  it("пустой месяц: нули, null у оценки, без NaN", () => {
    const s = buildMonthSummary(input({ txs: [], findings: [] }));
    expect(s.money).toMatchObject({ spentNet: 0, liveFills: 0, unpricedFills: 0, priceSource: "none", violationNet: 0, violationFills: 0, violationLiters: 0, violationUnpricedFills: 0 });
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

describe("buildMonthSummary — исход аудита", () => {
  const many = (rule: string, n: number, status: FindingRow["status"] = "violation") =>
    Array.from({ length: n }, (_, i) => viol(`${rule}-${i}`, "transaction", { tx: "A" }, { rule, status }));

  it("шесть видов правил: четыре частых по убыванию, при равенстве по ключу, остальные одной записью", () => {
    const f = [...many("A1", 3), ...many("A2", 2), ...many("A3", 2), ...many("A4", 1), ...many("A5", 1), ...many("A6", 1)];
    const s = buildMonthSummary(input({ findings: f }));
    const key = (rule: string) => ruleNameKey({ rule });
    const tail = [key("A4"), key("A5"), key("A6")].sort()[0];
    expect(s.outcome.byRule.map((r) => r.key)).toEqual([key("A1"), ...[key("A2"), key("A3")].sort(), tail, "other"]);
    expect(s.outcome.byRule.map((r) => r.n)).toEqual([3, 2, 2, 1, 2]);
    expect(s.outcome.byRule.at(-1)).toEqual({ key: "other", n: 2 });
  });

  it("три решения считаются отдельно; открытые и ушедшие не входят; пустые виды не пишутся", () => {
    const f = [
      ...many("A1", 2, "ok"), ...many("A2", 1, "checked"), ...many("A3", 3, "wrong_vehicle"), ...many("A4", 1, "violation"),
      viol("o", "transaction", { tx: "A" }, { status: "open" }),
      viol("g", "transaction", { tx: "A" }, { status: "violation", gone: true }),
    ];
    const s = buildMonthSummary(input({ findings: f }));
    expect(s.outcome).toMatchObject({ ok: 3, wrongVehicle: 3, violation: 1 });
    expect(s.outcome.byRule.reduce((a, r) => a + r.n, 0)).toBe(7);
    expect(s.outcome.byRule).toHaveLength(4);
    expect(s.outcome.byRule.every((r) => r.n > 0)).toBe(true);
  });

  it("решённая A9 (без привязки) входит в исход: нарушений столько же, сколько в деньгах", () => {
    const s = buildMonthSummary(input({
      txs: [A], findings: [viol("a9", "transaction", { tx: "A" }, { rule: "A9", status: "violation" })],
    }));
    expect(s.outcome.violation).toBe(1);
    expect(s.outcome.violation).toBe(s.counts.violations);
  });

  it("пустой месяц: нули и пустой byRule", () => {
    expect(buildMonthSummary(input()).outcome).toEqual({ ok: 0, wrongVehicle: 0, violation: 0, byRule: [] });
  });
});

describe("buildMonthSummary — расход парка", () => {
  const groups = [
    ...["a1", "a2", "a3", "a4"].map((id, i) => veh(id, { groupKey: "g1", consumption: 10 + i })),
    ...["b1", "b2", "b3"].map((id, i) => veh(id, { groupKey: "g2", make: "VW", model: "Crafter", consumption: 12 + i })),
    ...["c1", "c2"].map((id) => veh(id, { groupKey: "g3", make: "Ford", model: "Transit", vehicleType: "van", consumption: 9 })),
    veh("d1", { groupKey: "g4", make: "Fiat", model: "Ducato", consumption: 8, estimated: true }),
  ];

  it("три самые большие группы по убыванию size; медиана и признаки — первой машины; оценка помечена", () => {
    const s = buildMonthSummary(input({ analytics: { product: "diesel", medianConsumption: 10.5, vehicles: groups } }));
    expect(s.fleet.groups.map((g) => [g.key, g.size])).toEqual([["g1", 4], ["g2", 3], ["g3", 2]]);
    expect(s.fleet.groups[0]).toEqual({ key: "g1", make: "Mercedes-Benz", model: "Sprinter", vehicleType: "van", size: 4, median: 11.5 });
    expect(s.fleet.groups[1]).toMatchObject({ make: "Volkswagen", model: "Crafter", median: 13 });
    expect(s.fleet.median).toBe(10.5);
    expect(s.fleet.product).toBe("diesel");
    expect(s.fleet.estimated).toBe(true);
  });

  it("сомнительный одометр, нулевой и пустой расход не идут ни в size, ни в медиану, ни в estimated", () => {
    const vs = [
      veh("a", { consumption: 10 }), veh("b", { consumption: 20 }),
      veh("x", { consumption: 99, odoDoubt: true, estimated: true }),
      veh("z", { consumption: 0, estimated: true }), veh("n", { consumption: null, estimated: true }),
    ];
    const s = buildMonthSummary(input({ analytics: { product: "diesel", medianConsumption: null, vehicles: vs } }));
    expect(s.fleet.groups).toEqual([{ key: "g1", make: "Mercedes-Benz", model: "Sprinter", vehicleType: "van", size: 2, median: 15 }]);
    expect(s.fleet.estimated).toBe(false);
  });

  it("одна модель в двух локациях — ОДНА группа по компании: size — сумма, медиана — по всем машинам", () => {
    const key = (loc: string) => `diesel|mercedes-benz|sprinter|van|${loc}`;
    const vs = [
      veh("a1", { groupKey: key("loc-a"), make: "MB", consumption: 10 }),
      veh("a2", { groupKey: key("loc-a"), make: "MB", consumption: 11 }),
      veh("b1", { groupKey: key("loc-b"), make: "Mercedes-Benz", consumption: 14 }),
      veh("b2", { groupKey: key("loc-b"), make: "Mercedes-Benz", consumption: 16 }),
    ];
    const s = buildMonthSummary(input({ analytics: { product: "diesel", medianConsumption: 12.5, vehicles: vs } }));
    expect(s.fleet.groups).toHaveLength(1);
    expect(s.fleet.groups[0]).toMatchObject({ key: "diesel|mercedes-benz|sprinter|van", size: 4, median: 12.5 });
    expect(s.fleet.groups[0].key).not.toContain("loc-");
    expect(s.fleet.groups[0].make).toBe("Mercedes-Benz");
  });

  it("три самые большие группы выбираются ПОСЛЕ слияния локаций", () => {
    const k = (model: string, loc: string) => `diesel|vw|${model}|van|${loc}`;
    // По локациям крупнейшие — по 3 машины (Caddy, Transporter, Crafter в одной локации);
    // Sprinter разбит на две локации по 2, а вместе — 4, и обязан стать первым.
    const vs = [
      ...["c1", "c2", "c3"].map((id) => veh(id, { groupKey: k("caddy", "x"), make: "VW", model: "Caddy" })),
      ...["t1", "t2", "t3"].map((id) => veh(id, { groupKey: k("transporter", "x"), make: "VW", model: "Transporter" })),
      ...["r1", "r2", "r3"].map((id) => veh(id, { groupKey: k("crafter", "x"), make: "VW", model: "Crafter" })),
      ...["s1", "s2"].map((id) => veh(id, { groupKey: k("sprinter", "x"), make: "VW", model: "Sprinter" })),
      ...["s3", "s4"].map((id) => veh(id, { groupKey: k("sprinter", "y"), make: "VW", model: "Sprinter" })),
    ];
    const s = buildMonthSummary(input({ analytics: { product: "diesel", medianConsumption: 10, vehicles: vs } }));
    expect(s.fleet.groups.map((g) => [g.key, g.size])).toEqual([
      ["diesel|vw|sprinter|van", 4], ["diesel|vw|caddy|van", 3], ["diesel|vw|crafter|van", 3],
    ]);
  });

  it("машина без группы в группы не идёт, но оценку несёт; нет машин — пусто", () => {
    const s = buildMonthSummary(input({ analytics: { product: "petrol", medianConsumption: 7, vehicles: [veh("a", { groupKey: null, estimated: true })] } }));
    expect(s.fleet).toEqual({ product: "petrol", median: 7, estimated: true, groups: [] });
    expect(buildMonthSummary(input()).fleet).toEqual({ product: "diesel", median: null, estimated: false, groups: [] });
  });
});

describe("buildMonthSummary — данные и хвосты", () => {
  const k = (id: string, reason: string, vehicle: string) =>
    viol(id, "vehicle_period", { vehicle }, { rule: "K", details: { reason }, status: "open" });

  it("сверка, ручная привязка, километры, срок", () => {
    const events = [evt("half_accepted", 2, { no_invoice: true })];
    const v = view({ halves: [half(1), half(2, { hasInvoice: false, matches: false, netDiff: null })], events, deadline: "2026-12-05", noConsumption: 3 });
    const s = buildMonthSummary(input({
      view: v,
      findings: [k("k1", "readings", "v1"), k("k2", "plan_gaps", "v1"), k("k3", "plan_gaps", "v1"), k("k4", "plan_gaps", "v2"),
        viol("kv", "vehicle_period", { vehicle: "v9" }, { rule: "K", details: { reason: "plan_gaps" }, gone: true })],
      txs: [A, { ...B, vehicle_override_id: "o1" }, { ...V, vehicle_override_id: "o2" }],
    }));
    expect(s.data).toEqual({
      objectionDeadline: "2026-12-05", noConsumption: 3, kmReadings: 1, kmPlanGapVehicles: 2, manualBound: 1,
      halves: [{ half: 1, state: "matches" }, { half: 2, state: "no_invoice_accepted" }],
    });
  });

  it("принятие со снимком расхождения — accepted; снимок разошёлся с текущим — open", () => {
    const events = [evt("half_accepted", 1, { net_diff: 4.5 }), evt("half_accepted", 2, { net_diff: 4.5 })];
    const s = buildMonthSummary(input({
      view: view({ events, halves: [half(1, { matches: false, netDiff: 4.5 }), half(2, { matches: false, netDiff: 9 })] }),
    }));
    expect(s.data.halves).toEqual([{ half: 1, state: "accepted" }, { half: 2, state: "open" }]);
  });

  it("счёта нет и принятия нет — open", () => {
    const s = buildMonthSummary(input({ view: view({ halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2)] }) }));
    expect(s.data.halves).toEqual([{ half: 1, state: "open" }, { half: 2, state: "matches" }]);
  });

  it("фирма счета не сверяет — обе половины not_reconciled", () => {
    const s = buildMonthSummary(input({ view: view({ reconcile: false, halves: [half(1, { hasInvoice: false, matches: false }), half(2)] }) }));
    expect(s.data.halves).toEqual([{ half: 1, state: "not_reconciled" }, { half: 2, state: "not_reconciled" }]);
  });

  it("пустой месяц: нули, срока нет", () => {
    const s = buildMonthSummary(input());
    expect(s.data).toMatchObject({ objectionDeadline: null, noConsumption: 0, kmReadings: 0, kmPlanGapVehicles: 0, manualBound: 0 });
  });
});

describe("buildMonthSummary — проходит строгий разбор", () => {
  it("пустой месяц", () => {
    expect(parseSummary(buildMonthSummary(input()))).not.toBeNull();
  });
  it("непустой месяц (id в базе — uuid)", () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const [F1, K1, C1, V1, EMP] = [1, 2, 3, 4, 5].map(id);
    const tA = { ...A, card_id: C1, vehicle_id: V1 };
    const tB = { ...B, card_id: C1, vehicle_id: V1 };
    const f = [
      viol(F1, "transaction", { tx: "A", card: C1, vehicle: V1 }),
      viol(K1, "vehicle_period", { vehicle: V1 }, { rule: "K", details: { reason: "readings" }, status: "open" }),
    ];
    const s = buildMonthSummary(input({
      txs: [tA, tB], findings: f, owners: owner([F1, person(EMP)]),
      analytics: { product: "diesel", medianConsumption: 10, vehicles: [veh("a"), veh("b", { consumption: 12 })] },
      view: view({ deadline: "2026-12-05", halves: [half(1), half(2, { hasInvoice: false, matches: false, netDiff: null })] }),
    }));
    expect(s.people).toHaveLength(1);
    expect(s.decisions).toHaveLength(1);
    expect(parseSummary(s)).toEqual(s);
    expectFinite(s);
  });
});

describe("analyticsForSummary — часть аналитики для итога", () => {
  it("берёт продукт, медиану текущего периода и поля машин; лишнее (имя, локация, сравнение) не несёт", () => {
    const vehicle = {
      id: "v1", plateNumber: "B-KW 1", driverName: "Anna", make: "Mercedes", model: "Sprinter", vehicleType: "van" as const,
      product: "diesel" as const, consumption: 11.2, estimated: true, odoDoubt: false, groupKey: "g1",
      locationId: "org", locationName: "Potsdam",
    };
    const out = analyticsForSummary({
      product: "diesel",
      current: { medianConsumption: 10.5 },
      vehicles: [vehicle],
    });
    expect(out).toEqual({
      product: "diesel",
      medianConsumption: 10.5,
      vehicles: [{
        id: "v1", consumption: 11.2, estimated: true, odoDoubt: false, groupKey: "g1",
        make: "Mercedes", model: "Sprinter", vehicleType: "van", product: "diesel",
      }],
    });
    expect(Object.keys(out.vehicles[0])).not.toContain("driverName");
    expect(Object.keys(out.vehicles[0])).not.toContain("locationName");
  });

  it("пустой парк и медиана null — так и уходят", () => {
    expect(analyticsForSummary({ product: "petrol", current: { medianConsumption: null }, vehicles: [] }))
      .toEqual({ product: "petrol", medianConsumption: null, vehicles: [] });
  });
});
