// A9 без шума (решения владельца №601 и №602, 08.12): заправки до начала журналов и у
// FLEX-водителя — спокойная строка на карту (`info`), настоящие дыры — `hard` с прежним
// ключом. Здесь — вид строки, движок, экран месяца, счётчик шага 2, текст и строки находки.
import { describe, expect, it } from "vitest";
import { DEFAULT_AUDIT_SETTINGS } from "./audit-settings";
import { a9Kind, a9KindOfFinding, buildA9Journal, type A9Journal } from "./a9-kind";
import { runRules, type RuleContext, type RuleTransaction } from "./rules";
import { findingText, splitForMonth, type FindingRow } from "./findings-query";
import { monthSummary, type MonthInput } from "./month";
import { rowsOfFinding, type DetailTxRow } from "./finding-details";
import { messages, LOCALES } from "@/lib/i18n/messages";

// Журнал карты начат 10.09, водитель emp-1 закреплён с 12.09 (10:00 UTC), emp-flex — FLEX.
const journal: A9Journal = buildA9Journal(
  [{ card_id: "card-1", occurred_on: "2026-09-12" }, { card_id: "card-1", occurred_on: "2026-09-10" }],
  [
    { employee_id: "emp-1", assigned_at: "2026-09-20T10:00:00Z" },
    { employee_id: "emp-1", assigned_at: "2026-09-12T10:00:00Z" },
    { employee_id: null, assigned_at: "2026-01-01T00:00:00Z" },
  ],
  ["emp-flex"],
);

const row = (over: Partial<{ cardId: string | null; employeeId: string | null; occurredAt: string; occurredLocal: string }> = {}) => ({
  cardId: "card-1", employeeId: "emp-1", occurredAt: "2026-09-17T06:10:00.000Z", occurredLocal: "2026-09-17T08:10", ...over,
});

describe("a9Kind — вид непривязанной заправки", () => {
  it("журнала нет — каждая настоящая, как до 08.12", () => {
    expect(a9Kind(row(), undefined)).toBe("real");
  });

  it("начало журнала карты — первая передача, а не последняя", () => {
    expect(journal.cardStart.get("card-1")).toBe("2026-09-10");
    expect(a9Kind(row({ occurredAt: "2026-09-09T20:00:00Z", occurredLocal: "2026-09-09T22:00" }), journal)).toBe("journal");
    // С первого дня журнала держатель неизвестен — уже настоящая дыра.
    expect(a9Kind(row({ employeeId: null, occurredAt: "2026-09-10T06:00:00Z", occurredLocal: "2026-09-10T08:00" }), journal)).toBe("real");
  });

  it("до первого закрепления водителя — до начала журнала; после — настоящая дыра", () => {
    expect(a9Kind(row({ occurredAt: "2026-09-11T06:00:00Z", occurredLocal: "2026-09-11T08:00" }), journal)).toBe("journal");
    expect(a9Kind(row(), journal)).toBe("real");
  });

  it("FLEX-водитель — своя пометка, даже без закреплений", () => {
    expect(a9Kind(row({ employeeId: "emp-flex" }), journal)).toBe("flex");
  });

  it("держатель неизвестен и журнал карты уже идёт — настоящая", () => {
    expect(a9Kind(row({ employeeId: null }), journal)).toBe("real");
  });

  it("вид находки читается из details; без пометки — настоящая", () => {
    expect(a9KindOfFinding({ kind: "journal" })).toBe("journal");
    expect(a9KindOfFinding({ kind: "flex" })).toBe("flex");
    expect(a9KindOfFinding({})).toBe("real");
    expect(a9KindOfFinding(null)).toBe("real");
  });
});

const tx = (over: Partial<RuleTransaction> = {}): RuleTransaction => ({
  txKey: "k", id: "tx-1", cardNumber: "482682", cardId: "card-1", employeeId: "emp-1", vehicleId: null,
  resolution: "no_vehicle", occurredAt: "2026-09-17T06:10:00.000Z", occurredLocal: "2026-09-17T08:10",
  liters: 50, product: "diesel", priceId: "price-1", ...over,
});

const ctx = (over: Partial<RuleContext> = {}): RuleContext => ({
  period: { from: "2026-09-01", to: "2026-09-15", half: "2026-09-H1", fromAt: "2026-09-01T00:00:00+02:00", toAt: "2026-09-16T00:00:00+02:00" },
  transactions: [],
  vehicles: [],
  statusEvents: {},
  handovers: [],
  holidays: new Map(),
  intervals: {},
  tz: "Europe/Berlin",
  ...over,
});

describe("движок: A9 по видам", () => {
  const rows = [
    tx({ txKey: "a", id: "a", occurredAt: "2026-09-05T06:00:00Z", occurredLocal: "2026-09-05T08:00" }),
    tx({ txKey: "b", id: "b", occurredAt: "2026-09-11T06:00:00Z", occurredLocal: "2026-09-11T08:00" }),
    tx({ txKey: "c", id: "c", occurredAt: "2026-09-14T06:00:00Z", occurredLocal: "2026-09-14T08:00" }),
    tx({ txKey: "d", id: "d", employeeId: "emp-flex", occurredAt: "2026-09-13T06:00:00Z", occurredLocal: "2026-09-13T08:00" }),
  ];

  it("одна строка на карту и вид: спокойные — info, дыра — hard с прежним ключом", () => {
    const out = runRules(ctx({ transactions: rows, a9Journal: journal }), DEFAULT_AUDIT_SETTINGS).filter((f) => f.rule === "A9");
    const byKey = new Map(out.map((f) => [f.dedupeKey, f]));
    expect(out).toHaveLength(3);

    const calm = byKey.get("A9:journal:card:482682:2026-09-H1");
    expect(calm?.severity).toBe("info");
    expect(calm?.details).toMatchObject({ kind: "journal", count: 2, since: "2026-09-10" });

    const flex = byKey.get("A9:flex:card:482682:2026-09-H1");
    expect(flex?.severity).toBe("info");
    expect(flex?.details).toMatchObject({ kind: "flex", count: 1 });

    // Ключ настоящей дыры не изменился: принятые раньше решения по ней не теряются.
    const real = byKey.get("A9:card:482682:2026-09-H1");
    expect(real?.severity).toBe("hard");
    expect(real?.details.count).toBe(1);
    expect(real?.details).not.toHaveProperty("kind");
  });

  it("без журнала — всё одной настоящей находкой, как раньше", () => {
    const out = runRules(ctx({ transactions: rows }), DEFAULT_AUDIT_SETTINGS).filter((f) => f.rule === "A9");
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("hard");
    expect(out[0].details.count).toBe(4);
  });
});

const finding = (over: Partial<FindingRow> = {}): FindingRow => ({
  id: "f1", rule: "A9", severity: "hard", subject_kind: "card_period", transaction_id: null, vehicle_id: null,
  card_id: "card-1", period_from: "2026-09-01", period_to: "2026-09-15", details: { card: "482682", count: 2 },
  status: "open", note: "", status_by: null, status_at: null, first_seen_at: "2026-09-16T08:00:00Z",
  last_seen_at: "2026-09-16T08:00:00Z", resolved_gone: false, ...over,
});

describe("экран месяца и счётчик шага 2", () => {
  it("спокойная A9 — отдельным блоком шага 2 (№642), решённая — к решённым привязки; дыра — в шаге 2", () => {
    const g = splitForMonth([
      finding({ id: "real" }),
      finding({ id: "calm", severity: "info", details: { card: "482682", count: 5, kind: "journal" } }),
      finding({ id: "calm-done", severity: "info", status: "ok", details: { card: "482682", count: 1, kind: "flex" } }),
    ], null);
    expect(g.binding.map((f) => f.id)).toEqual(["real"]);
    expect(g.bindingCalm.map((f) => f.id)).toEqual(["calm"]);
    expect(g.setup).toEqual([]);
    expect(g.bindingDecided.map((f) => f.id)).toEqual(["calm-done"]);
  });

  it("шаг 2 считает только настоящие дыры", () => {
    const input: MonthInput = {
      month: "2026-09", today: "2026-10-12", auditStart: "2026-01", reconcile: false, events: [],
      halves: [
        { half: 1, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: null },
        { half: 2, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: null },
      ], txCount: 10, vehicles: [],
      findings: [
        { id: "a", rule: "A9", severity: "hard", status: "open", resolved_gone: false, status_by: null, status_at: null, first_seen_at: "2026-09-10T00:00:00Z" },
        { id: "b", rule: "A9", severity: "info", status: "open", resolved_gone: false, status_by: null, status_at: null, first_seen_at: "2026-09-10T00:00:00Z" },
      ],
    };
    expect(monthSummary(input).step2).toBe(1);
  });
});

describe("текст спокойной строки", () => {
  const fmt = { num: (v: number, d = 0) => v.toFixed(d), date: (iso: string) => `D(${iso})`, dateTime: (iso: string) => iso, label: (k: string) => `[${k}]` };

  it("до начала журнала — с датой начала; без даты — отдельный текст", () => {
    const withDate = findingText({ rule: "A9", severity: "info", details: { card: "482682", count: 2, liters: 90, kind: "journal", since: "2026-09-10" } }, fmt);
    expect(withDate.key).toBe("auditTextUnlinkedJournal");
    expect(withDate.values.since).toBe("D(2026-09-10)");
    expect(findingText({ rule: "A9", severity: "info", details: { card: "482682", count: 2, liters: 90, kind: "journal" } }, fmt).key)
      .toBe("auditTextUnlinkedJournalNoDate");
  });

  it("FLEX — свой текст; настоящая — прежний", () => {
    expect(findingText({ rule: "A9", severity: "info", details: { card: "1", count: 1, liters: 1, kind: "flex" } }, fmt).key).toBe("auditTextUnlinkedFlex");
    expect(findingText({ rule: "A9", severity: "hard", details: { card: "1", count: 1, liters: 1, reasons: "no_vehicle" } }, fmt).key).toBe("auditTextUnlinked");
  });

  it("плейсхолдеры одинаковы во всех языках", () => {
    for (const key of ["auditTextUnlinkedJournal", "auditTextUnlinkedJournalNoDate", "auditTextUnlinkedFlex"] as const) {
      const ref = (messages.de[key].match(/\{\w+\}/g) ?? []).sort();
      for (const l of LOCALES) expect((messages[l][key].match(/\{\w+\}/g) ?? []).sort()).toEqual(ref);
    }
  });
});

describe("строки находки — только своего вида", () => {
  const tr = (id: string, day: string, employee = "emp-1"): DetailTxRow & { employee_id: string; occurred_at: string } => ({
    id, product: "diesel", card_id: "card-1", card_number_raw: "482682", vehicle_id: null, resolution: "no_vehicle",
    occurred_local: `${day}T08:00`, occurred_at: `${day}T06:00:00Z`, employee_id: employee,
  });
  const rows = [tr("early", "2026-09-05"), tr("hole", "2026-09-14"), tr("flex", "2026-09-13", "emp-flex")];
  const kindOf = (r: (typeof rows)[number]) =>
    a9Kind({ cardId: r.card_id, employeeId: r.employee_id, occurredAt: r.occurred_at, occurredLocal: r.occurred_local }, journal);

  it("«Указать машину» спокойной строки не задевает строки настоящей дыры", () => {
    const ids = (f: FindingRow) => rowsOfFinding(f, rows, kindOf).map((r) => r.id);
    expect(ids(finding())).toEqual(["hole"]);
    expect(ids(finding({ severity: "info", details: { card: "482682", kind: "journal" } }))).toEqual(["early"]);
    expect(ids(finding({ severity: "info", details: { card: "482682", kind: "flex" } }))).toEqual(["flex"]);
  });

  it("без журнала — все строки карты, как раньше", () => {
    expect(rowsOfFinding(finding(), rows).map((r) => r.id)).toEqual(["early", "hole", "flex"]);
  });
});
