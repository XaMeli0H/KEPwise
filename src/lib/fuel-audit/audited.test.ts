// AdBlue вне аудита (решение владельца 12.11.2026). Здесь — одно место «аудируем ли продукт» и
// то, что происходит с ЗАКРЫТЫМ месяцем, когда его всё же пересчитывают (поздний документ или
// платформенный полный пересчёт «включая закрытые»): замечания по AdBlue уходят в «больше не
// актуально», а месяц не открывается, решения и их даты не меняются, и «решений изменилось
// после закрытия» не растёт.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isAuditedProduct, needsBinding } from "./audited";
import { buildIntervals } from "./consumption";
import { keysHeldInClosedMonths, keysToMarkGone, lastYearConsumption } from "./findings-server";
import { planVerdictLapses } from "./verdict-snapshot";
import { monthStatus, monthSummary, type MonthInput } from "./month";
import { closedMonthsOf, frozenMonths, passHalves } from "./month-reopen";
import { decisionsChanged, SUMMARY_VERSION, type MonthSummarySnapshot } from "./month-summary";
import type { FuelAuditMonthEvent, FuelProduct, FuelTransactionResolution } from "@/types/database";

describe("isAuditedProduct / needsBinding", () => {
  it("вне аудита только AdBlue; «другое» и всё остальное проверяется", () => {
    const all: FuelProduct[] = ["diesel", "petrol", "electric", "adblue", "other"];
    expect(all.filter(isAuditedProduct)).toEqual(["diesel", "petrol", "electric", "other"]);
  });

  it("привязки просит не привязанная заправка проверяемого продукта", () => {
    const unbound: FuelTransactionResolution[] = ["no_card", "no_holder", "no_vehicle"];
    for (const resolution of unbound) {
      expect(needsBinding({ product: "diesel", resolution })).toBe(true);
      expect(needsBinding({ product: "other", resolution })).toBe(true);
      expect(needsBinding({ product: "adblue", resolution })).toBe(false);
    }
    expect(needsBinding({ product: "diesel", resolution: "resolved" })).toBe(false);
    expect(needsBinding({ product: "diesel", resolution: "override" })).toBe(false);
  });
});

// ── Закрытый месяц ────────────────────────────────────────────────────────────

const M = "2026-10";
const CLOSED_AT = "2026-11-03T10:00:00Z";
const closeEvent: FuelAuditMonthEvent = {
  id: "e1", organization_id: "o", month: `${M}-01`, kind: "closed", half: null, vehicle_id: null,
  reason_code: "manual", reason: "", details: {}, actor_id: "u", created_at: CLOSED_AT,
};

type F = MonthInput["findings"][number];
const f = (id: string, rule: string, severity: F["severity"], status: F["status"], extra: Partial<F> = {}): F => ({
  id, rule, severity, status, resolved_gone: false, status_by: status === "open" ? null : "u",
  status_at: status === "open" ? null : "2026-11-02T09:00:00Z", first_seen_at: "2026-10-05T00:00:00Z", ...extra,
});

/** Закрытый октябрь: решённые дизельные и AdBlue-замечания, мягкое AdBlue после закрытия, info. */
const findings: F[] = [
  f("d1", "A1", "soft", "ok"),
  f("d2", "A2", "hard", "violation"),
  f("d3", "A9", "hard", "wrong_vehicle"),
  f("ab1", "A3", "soft", "ok"),
  f("ab2", "A11", "soft", "violation"),
  f("ab3", "A9", "hard", "ok"),
  // Появилось уже после закрытия и ждёт — «после закрытия появилось», в «осталось» не идёт.
  f("ab4", "A6", "soft", "open", { first_seen_at: "2026-11-05T00:00:00Z" }),
  f("ab5", "A10", "info", "open"),
];
const ADBLUE = new Set(["ab1", "ab2", "ab3", "ab4", "ab5"]);

const input = (list: readonly F[]): MonthInput => ({
  month: M, today: "2026-11-12", auditStart: "2026-01", reconcile: true, events: [closeEvent],
  halves: [
    { half: 1, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: "2026-10-20" },
    { half: 2, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: "2026-11-05" },
  ],
  txCount: 40, findings: list, vehicles: [],
});

/** Ровно то, что пишет пересчёт ушедшим находкам: `resolved_gone = true`, и больше ничего. */
const goneAdblue = findings.map((x) => (ADBLUE.has(x.id) ? { ...x, resolved_gone: true } : x));

describe("закрытый месяц: замечания AdBlue уходят в «больше не актуально»", () => {
  it("месяц остаётся закрытым, «осталось» не растёт", () => {
    const before = input(findings);
    const after = input(goneAdblue);
    expect(monthStatus(before, monthSummary(before))).toBe("closed");
    expect(monthStatus(after, monthSummary(after))).toBe("closed");
    expect(monthSummary(after).left).toBe(0);
    expect(monthSummary(after).step2).toBe(0);
    // Ушла и мягкая «после закрытия»: она снова не держит месяц и не открывает его.
    expect(monthSummary(before).lateSoft).toBe(1);
    expect(monthSummary(after).lateSoft).toBe(0);
  });

  it("решения, их авторы и даты, первое появление — те же; меняется только пометка «ушла»", () => {
    for (let i = 0; i < findings.length; i++) {
      const { resolved_gone: wasGone, ...was } = findings[i];
      const { resolved_gone: isGone, ...now } = goneAdblue[i];
      expect(now).toEqual(was);
      expect(isGone).toBe(ADBLUE.has(findings[i].id) || wasGone);
    }
  });

  it("«решений изменилось после закрытия» не меняется", () => {
    const summary: MonthSummarySnapshot = {
      v: SUMMARY_VERSION, month: M,
      money: {
        spentNet: 1000, liveFills: 40, unpricedFills: 0, priceSource: "invoice",
        violationNet: 0, violationFills: 0, violationLiters: 0, violationUnpricedFills: 0,
        overNorm: { liters: 0, vehicles: 0, estimateEur: null, unpricedFindings: 0 },
      },
      counts: { violations: 2, peopleWithViolations: 1 },
      prevMonthHadSnapshot: false,
      decisions: findings.filter((x) => x.status !== "open").map((x) => ({ id: x.id, v: x.status as "ok" | "violation" | "wrong_vehicle" })),
    } as MonthSummarySnapshot;
    expect(decisionsChanged(summary, findings)).toBe(0);
    expect(decisionsChanged(summary, goneAdblue)).toBe(0);
  });
});

describe("кто пересчитывает закрытый месяц", () => {
  const journal = [{ month: `${M}-01`, kind: "closed" as const, created_at: CLOSED_AT }];
  const halves = [`${M}-H1`, `${M}-H2`, "2026-11-H1"];

  it("смена порогов и «Повторить» (skipClosed) закрытый месяц не считают и не проверяют", () => {
    const pass = passHalves(halves, closedMonthsOf(journal), null, true);
    expect(pass).toEqual({ compute: ["2026-11-H1"], check: [] });
  });

  it("рядовой проход не считает месяц, закрытый ДО смены порогов (заморозка)", () => {
    const frozen = frozenMonths(journal, "2026-11-10T00:00:00Z");
    expect(passHalves(halves, frozen, null, false).compute).toEqual(["2026-11-H1"]);
  });

  it("рядовой проход СЧИТАЕТ закрытый месяц, если пороги после закрытия не меняли", () => {
    // Это и есть «месяц пересчитался»: тогда его замечания AdBlue уходят (ниже), а месяц
    // проверяется на «открыть снова» по обычным правилам — ушедшее его не открывает.
    expect(frozenMonths(journal, null).size).toBe(0);
    expect(passHalves(halves, frozenMonths(journal, null), null, false).compute).toEqual(halves);
  });

  it("пересчитанная половина помечает ушедшими ключи AdBlue, которых движок больше не выдал", () => {
    const stored = [
      { dedupe_key: "A1:tx:diesel-1", period_from: "2026-10-16", resolved_gone: false },
      { dedupe_key: "A3:tx:adblue-1", period_from: "2026-10-16", resolved_gone: false },
      { dedupe_key: "A11:veh:v1:2026-10-H2", period_from: "2026-10-16", resolved_gone: false },
      // Половина не в проходе — её не трогаем.
      { dedupe_key: "A3:tx:adblue-2", period_from: "2026-10-01", resolved_gone: false },
    ];
    const produced = new Set(["A1:tx:diesel-1"]);
    expect(keysToMarkGone(stored, produced, new Set(["2026-10-H2"]))).toEqual(["A3:tx:adblue-1", "A11:veh:v1:2026-10-H2"]);
  });

  it("пересчёт пишет ушедшим одну колонку — resolved_gone (решение, его дата и снимок нетронуты)", () => {
    const src = readFileSync(join(__dirname, "findings-server.ts"), "utf8");
    const goneWrites = src.match(/\.update\(\{ resolved_gone: true \}\)/g) ?? [];
    expect(goneWrites).toHaveLength(1);
    // И та же запись не задевает строк, которые уже ушли (повторная пометка — ничего не пишет).
    expect(src).toMatch(/\.update\(\{ resolved_gone: true \}\)\s*\n\s*\.eq\("organization_id", head\)\.in\("dedupe_key", part\)\.eq\("resolved_gone", false\)/);
  });
});

describe("закрытый месяц: ключ находки AdBlue другому продукту не отдаётся (12.11)", () => {
  // N, A11, A8 держат одну находку на ключ и называют худший продукт. Без AdBlue под тем же
  // ключом может выйти дизель — в закрытом месяце это погасило бы решение и открыло месяц.
  const closed = new Set([M]);
  const row = (rule: string, key: string, product: string, periodFrom: string) => ({
    dedupe_key: key, rule, period_from: periodFrom, details: { product } as Record<string, unknown>,
  });
  const storedAs = (entries: [string, string][]) =>
    new Map(entries.map(([key, product]) => [key, { details: { product } as Record<string, unknown> }]));

  const a8 = row("A8", "A8:card:c1:2026-10-06", "diesel", "2026-10-06");
  const n = row("N", "N:veh:v1:2026-10-H2", "diesel", "2026-10-16");
  const a11 = row("A11", "A11:veh:v1:2026-10-H2", "petrol", "2026-10-16");

  it("закрытый месяц, сохранена AdBlue, новый результат — дизель: строка остаётся как есть (жёсткий A8 и мягкие N/A11)", () => {
    const stored = storedAs([[a8.dedupe_key, "adblue"], [n.dedupe_key, "adblue"], [a11.dedupe_key, "adblue"]]);
    expect([...keysHeldInClosedMonths([a8, n, a11], stored, closed)].sort()).toEqual([a11.dedupe_key, a8.dedupe_key, n.dedupe_key].sort());
    // Удержанный ключ считается выданным — ушедшим его не помечают.
    const gone = keysToMarkGone(
      [{ dedupe_key: n.dedupe_key, period_from: "2026-10-16", resolved_gone: false }],
      new Set([n.dedupe_key]),
      new Set(["2026-10-H2"]),
    );
    expect(gone).toEqual([]);
  });

  it("удержанная строка до планирования решений не доходит: решение по AdBlue в закрытом месяце не гаснет", () => {
    const decided = { product: "adblue", consumption: 46.3, count: 17 };
    const stored = new Map([[a11.dedupe_key, { id: "f1", status: "ok", status_at: "2026-11-02T09:00:00Z", decided_details: decided, details: decided }]]);
    const all = [{ ...a11, details: { product: "diesel", consumption: 14, count: 17 } }];
    const held = keysHeldInClosedMonths(all, stored, closed);
    const rows = all.filter((r) => !held.has(r.dedupe_key));
    expect(rows).toEqual([]);
    expect(planVerdictLapses(rows, stored).lapses).toEqual([]);
    // Тот же ключ в открытом месяце — не удержан, и решение по AdBlue гаснет (смена продукта).
    expect(planVerdictLapses(all, stored).lapses).toHaveLength(1);
  });

  it("закрытый месяц, сохранена AdBlue, нового нет (только AdBlue): ключ не удержан и уходит в «больше не актуально»", () => {
    const stored = storedAs([[n.dedupe_key, "adblue"]]);
    expect(keysHeldInClosedMonths([], stored, closed).size).toBe(0);
    const gone = keysToMarkGone([{ dedupe_key: n.dedupe_key, period_from: "2026-10-16", resolved_gone: false }], new Set(), new Set(["2026-10-H2"]));
    expect(gone).toEqual([n.dedupe_key]);
  });

  it("открытый месяц — те же данные: дизель занимает ключ, как обычно", () => {
    const stored = storedAs([[a8.dedupe_key, "adblue"], [n.dedupe_key, "adblue"]]);
    expect(keysHeldInClosedMonths([a8, n], stored, new Set()).size).toBe(0);
    expect(keysHeldInClosedMonths([a8, n], stored, new Set(["2026-09"])).size).toBe(0);
  });

  it("сохранён дизель, новый — дизель: обычное обновление; правила по заправке не удерживаются", () => {
    expect(keysHeldInClosedMonths([a8, n], storedAs([[a8.dedupe_key, "diesel"], [n.dedupe_key, "diesel"]]), closed).size).toBe(0);
    const a2 = row("A2", "A2:tx:k1", "diesel", "2026-10-16");
    expect(keysHeldInClosedMonths([a2], storedAs([[a2.dedupe_key, "adblue"]]), closed).size).toBe(0);
    // Новой находки под ключом раньше не было — удерживать нечего.
    expect(keysHeldInClosedMonths([n], new Map(), closed).size).toBe(0);
  });
});

describe("запасная граница A11 — расход прошлого года (сервер пересчёта)", () => {
  const ivs = buildIntervals(
    [
      { recordedAt: "2025-09-16T00:00:00+02:00", odometer: 100_000, source: "monthly_round" },
      { recordedAt: "2025-10-01T00:00:00+02:00", odometer: 101_000, source: "monthly_round" },
    ],
    [
      { occurredAt: "2025-09-20T10:00:00+02:00", liters: 100, product: "diesel" },
      { occurredAt: "2025-09-21T10:00:00+02:00", liters: 31, product: "adblue" },
      { occurredAt: "2025-09-22T10:00:00+02:00", liters: 5, product: "other" },
    ],
  );
  const back = { fromAt: "2025-09-16T00:00:00+02:00", toAt: "2025-10-01T00:00:00+02:00" };

  it("считается по дизелю как прежде; AdBlue и «прочее» не попадают", () => {
    const out = lastYearConsumption(["v1", "v2"], { v1: ivs }, back);
    expect(out).toEqual({ v1: { diesel: 10 } });
  });

  it("машина только с AdBlue — прошлого года нет вовсе", () => {
    const only = buildIntervals(
      [
        { recordedAt: "2025-09-16T00:00:00+02:00", odometer: 100_000, source: "monthly_round" },
        { recordedAt: "2025-10-01T00:00:00+02:00", odometer: 101_000, source: "monthly_round" },
      ],
      [{ occurredAt: "2025-09-21T10:00:00+02:00", liters: 31, product: "adblue" }],
    );
    expect(lastYearConsumption(["v1"], { v1: only }, back)).toEqual({});
  });
});

describe("пересчёт: удержание ключей закрытого месяца подключено", () => {
  const src = readFileSync(join(__dirname, "findings-server.ts"), "utf8");
  it("журнал читается у любого прохода, удержанные строки не пишутся и не гаснут, ушедшими не помечаются", () => {
    expect(src).toMatch(/readMonthJournal\(head\),\n\s*\]\);/);
    expect(src).toMatch(/const closedNow = closedMonthsOf\(fullJournal \?\? \[\]\);/);
    expect(src).toMatch(/const held = keysHeldInClosedMonths\(allRows, storedByKey, closedNow\);/);
    expect(src).toMatch(/const rows = allRows\.filter\(\(r\) => !held\.has\(r\.dedupe_key\)\);/);
    expect(src).toMatch(/keysToMarkGone\(stored\.data, new Set\(allRows\.map/);
    // Всё, что пишет и гасит, идёт по `rows` (без удержанных), а не по `allRows`.
    expect(src).toMatch(/planVerdictLapses\(rows, storedByKey, closedKeys\)/);
    expect(src).toMatch(/idsBackFromGone\(rows, storedByKey\)/);
    expect(src).toMatch(/for \(const part of chunk\(rows, WRITE_CHUNK\)\)/);
  });
});
