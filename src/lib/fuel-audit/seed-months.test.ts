// Раскладка месяцев сида (seed-months.ts) и её согласие с правилами статуса месяца.
// Вторая половина — главное: раскладка в сиде нужна, чтобы на экране были ВСЕ статусы, и если
// правило статуса поменяется, сид молча перестанет показывать нужное. Здесь входы собраны так,
// как их собирают строки сида (scripts/seed-fuel-months.ts), и прогнаны через настоящие правила.
import { describe, expect, it } from "vitest";
import {
  ACCEPTED_HALF_DIFF, FUEL_PEOPLE, PILOT_MONTH_PLAN, addMonths, currentMonth, demoMonthPlan, lastFinishedMonth, pilotAuditStart, pilotMonths,
  weekdayWithin, type SeedMonthPlan,
} from "./seed-months";
import { monthStatus, monthSummary, type HalfState, type MonthInput } from "./month";
import type { FuelAuditMonthEvent } from "@/types/database";

describe("addMonths", () => {
  it("назад через границу года", () => {
    expect(addMonths("2026-02", -3)).toBe("2025-11");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-01", -13)).toBe("2024-12");
  });
  it("вперёд через границу года", () => {
    expect(addMonths("2025-11", 3)).toBe("2026-02");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-10", 0)).toBe("2026-10");
  });
});

describe("последний завершённый месяц", () => {
  it("в середине месяца и в первый/последний день", () => {
    expect(lastFinishedMonth("2026-10-11")).toBe("2026-09");
    expect(lastFinishedMonth("2026-10-01")).toBe("2026-09");
    expect(lastFinishedMonth("2026-10-31")).toBe("2026-09");
  });
  it("в январе — декабрь прошлого года", () => {
    expect(lastFinishedMonth("2026-01-05")).toBe("2025-12");
  });
  it("currentMonth", () => expect(currentMonth("2026-10-11")).toBe("2026-10"));
});

describe("pilotMonths", () => {
  it("от старых к новым, подряд, последний — последний завершённый", () => {
    const months = pilotMonths("2026-10-11");
    expect(months.map((m) => m.month)).toEqual([
      "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09",
    ]);
    expect(months[months.length - 1].month).toBe(lastFinishedMonth("2026-10-11"));
    expect(months[months.length - 1].plan).toBe("waiting_invoice");
  });
  it("через границу года", () => {
    const months = pilotMonths("2026-03-02");
    expect(months[0].month).toBe("2025-07");
    expect(months[months.length - 1].month).toBe("2026-02");
  });
  it("начало аудита — первый «закрытый», раньше него минимум два месяца с данными", () => {
    const today = "2026-10-11";
    const start = pilotAuditStart(today);
    const months = pilotMonths(today);
    expect(months.find((m) => m.plan === "closed")?.month).toBe(start);
    const before = months.filter((m) => m.plan === "before_start");
    expect(before.length).toBeGreaterThanOrEqual(2);
    expect(before.every((m) => m.month < start)).toBe(true);
    expect(months.filter((m) => m.plan !== "before_start").every((m) => m.month >= start)).toBe(true);
  });
  it("в плане есть каждое состояние месяца, которое зависит от данных", () => {
    const plans = new Set(PILOT_MONTH_PLAN.map((p) => p.plan));
    for (const p of ["before_start", "closed", "reopened", "ready", "empty", "in_work", "waiting_invoice"] as const) {
      expect(plans.has(p)).toBe(true);
    }
  });
});

describe("demoMonthPlan", () => {
  const months = ["2025-11", "2025-12", "2026-01", "2026-08", "2026-09"];
  it("закрывает всё от начала до месяца перед последним завершённым", () => {
    const plan = demoMonthPlan("2026-10-11", months);
    expect(plan.auditStart).toBe("2025-11");
    expect(plan.closed).toEqual(["2025-11", "2025-12", "2026-01", "2026-08"]);
    expect(plan.closed).not.toContain("2026-09");
  });
  it("нет ни одного месяца со счётом — начала нет, закрывать нечего", () => {
    expect(demoMonthPlan("2026-10-11", [])).toEqual({ auditStart: null, closed: [] });
  });
  it("единственный месяц — последний завершённый: он остаётся в работе", () => {
    expect(demoMonthPlan("2026-10-11", ["2026-09"])).toEqual({ auditStart: "2026-09", closed: [] });
  });
});

// ── Согласие с правилами статуса ──
let seq = 0;
const ev = (kind: FuelAuditMonthEvent["kind"], extra: Partial<FuelAuditMonthEvent> = {}): FuelAuditMonthEvent => ({
  id: `e${++seq}`, organization_id: "o", month: "2026-05-01", kind, half: null, vehicle_id: null,
  reason_code: "manual", reason: "", details: {}, actor_id: "u", created_at: `2026-10-11T10:${String(seq % 60).padStart(2, "0")}:00Z`, ...extra,
});
const half = (n: 1 | 2, extra: Partial<HalfState> = {}): HalfState => ({
  half: n, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: "2026-06-03", ...extra,
});
const finding = (rule: string, severity: "hard" | "soft", extra: Record<string, unknown> = {}) => ({
  id: `f${++seq}`, rule, severity, status: "open" as const, resolved_gone: false,
  status_by: null, status_at: null, first_seen_at: "2026-10-11T09:00:00Z", ...extra,
});
const veh = (id: string, lastOdometerAt: string | null) => ({ id, lastOdometerAt, hasTwoPoints: lastOdometerAt != null });

/** Вход месяца ровно такой, каким его соберёт загрузчик по строкам сида для состояния `plan`. */
function seededInput(plan: SeedMonthPlan): MonthInput {
  const today = "2026-10-11";
  const base: MonthInput = {
    month: "2026-05", today, auditStart: pilotAuditStart(today), reconcile: true, events: [],
    halves: [half(1), half(2)], txCount: 12, findings: [], vehicles: [veh("v1", "2026-10-11T08:00")],
  };
  switch (plan) {
    case "before_start": return { ...base, month: "2026-03", halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2, { hasInvoice: false, matches: false, netDiff: null })] };
    case "closed": return { ...base, month: "2026-04", events: [ev("closed")] };
    case "reopened": return { ...base, events: [ev("closed"), ev("reopened", { actor_id: null, reason_code: "new_invoice", details: { doc_no: "R-1" } })] };
    case "ready": return { ...base, month: "2026-06" };
    case "empty": return { ...base, month: "2026-07", txCount: 0, vehicles: [], halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2, { hasInvoice: false, matches: false, netDiff: null })] };
    case "in_work": return {
      ...base, month: "2026-08",
      // Первая половина расходится и принята (снимок — то же число), вторая — нет.
      halves: [half(1, { matches: false, netDiff: ACCEPTED_HALF_DIFF, accepted: true }), half(2, { matches: false, netDiff: -6.4 })],
      events: [
        ev("half_accepted", { half: 1, reason: "Servicegebühr", details: { net_diff: ACCEPTED_HALF_DIFF } }),
        ev("vehicle_excluded", { vehicle_id: "v1", reason: "Leasingrückgabe" }),
      ],
      // Третья находка решена «не та машина» — в счёт не идёт.
      findings: [finding("A2", "hard"), finding("A3", "soft"), finding("A3", "soft", { status: "wrong_vehicle", status_by: "u" })],
    };
    case "waiting_invoice": return {
      ...base, month: "2026-09",
      halves: [half(1), half(2, { hasInvoice: false, matches: false, netDiff: null })],
      findings: [finding("A9", "hard"), finding("A2", "hard"), finding("A3", "soft")],
      // Одна машина — с показанием после порога, вторая (импортная) — без единого.
      vehicles: [veh("v1", "2026-10-11T08:00"), veh("bare", null)],
    };
    default: throw new Error(plan);
  }
}

describe("раскладка сида даёт ожидаемый статус месяца", () => {
  const expected: Record<SeedMonthPlan, string> = {
    before_start: "before_start", closed: "closed", reopened: "reopened", ready: "ready",
    empty: "empty", in_work: "in_work", waiting_invoice: "waiting_invoice",
  };
  for (const plan of Object.keys(expected) as SeedMonthPlan[]) {
    it(`${plan} → ${expected[plan]}`, () => {
      const input = seededInput(plan);
      expect(monthStatus(input, monthSummary(input))).toBe(expected[plan]);
    });
  }

  it("хвост последнего завершённого месяца есть на КАЖДОМ шаге", () => {
    const s = monthSummary(seededInput("waiting_invoice"));
    expect(s.step1).toBe(1); // половина без счёта
    expect(s.step2).toBe(1); // A9: карта без держателя
    expect(s.step3).toBe(1); // машина с заправкой без показания
    expect(s.step4).toBe(2); // открытые hard и soft
    expect(s.waitingInvoice).toBe(true);
  });

  it("«в работе» не ждёт счёт: хвост — расхождение со счётом и находки", () => {
    const s = monthSummary(seededInput("in_work"));
    expect(s.waitingInvoice).toBe(false);
    expect(s.step1).toBe(1);
    expect(s.step4).toBe(2);
    expect(s.left).toBe(3);
  });

  it("«в работе» несёт все пометки месяца, и они действуют", () => {
    const input = seededInput("in_work");
    const s = monthSummary(input);
    // Принятая половина из счётчика ушла, непринятая осталась; машина вне аудита шаг 3 не трогает.
    expect(s.step1).toBe(1);
    expect(s.step3).toBe(0);
    expect(input.findings.filter((f) => f.status === "wrong_vehicle")).toHaveLength(1);
    // Снимок на цент другой — принятие гаснет: число в счёте и в событии обязано быть одним.
    const lapsed = { ...input, halves: [half(1, { matches: false, netDiff: ACCEPTED_HALF_DIFF - 0.01 }), input.halves[1]] as [HalfState, HalfState] };
    expect(monthSummary(lapsed).step1).toBe(2);
  });

  it("люди прогона: сотрудник депо с записью вне головной фирмы и просмотр в фирме без выписок", () => {
    const depot = FUEL_PEOPLE.filter((p) => p.depot);
    expect(depot).toHaveLength(1);
    expect(depot[0]).toMatchObject({ org: "Depot Süd", fuel: "edit" });
    expect(FUEL_PEOPLE.find((p) => !p.depot)).toMatchObject({ org: "Demo Nord", fuel: "view" });
    expect(new Set(FUEL_PEOPLE.map((p) => p.email)).size).toBe(FUEL_PEOPLE.length);
  });

  it("чистые месяцы закрыть можно: осталось 0", () => {
    for (const plan of ["closed", "reopened", "ready"] as const) {
      expect(monthSummary(seededInput(plan)).left).toBe(0);
    }
  });
});

describe("weekdayWithin", () => {
  it("будний день остаётся как есть", () => {
    expect(weekdayWithin("2026-09-01", "2026-09-15", "2026-09-02")).toBe("2026-09-02"); // вторник
  });
  it("суббота и воскресенье уходят на понедельник", () => {
    expect(weekdayWithin("2026-09-01", "2026-09-15", "2026-09-05")).toBe("2026-09-07");
    expect(weekdayWithin("2026-09-01", "2026-09-15", "2026-09-06")).toBe("2026-09-07");
  });
  it("в конце половины, если вперёд будней нет, — назад", () => {
    // 15.08.2026 — суббота, 16-е уже вторая половина: берём пятницу 14-го
    expect(weekdayWithin("2026-08-01", "2026-08-15", "2026-08-15")).toBe("2026-08-14");
    expect(weekdayWithin("2026-02-16", "2026-02-28", "2026-02-28")).toBe("2026-02-27"); // 28.02.2026 — суббота
  });
  it("желаемый день за концом половины (февраль не високосного года) остаётся внутри", () => {
    const d = weekdayWithin("2026-02-16", "2026-02-28", "2026-03-02");
    expect(d >= "2026-02-16" && d <= "2026-02-28").toBe(true);
    expect(d).toBe("2026-02-27");
  });
});
