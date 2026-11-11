import { describe, expect, it } from "vitest";
import {
  activeMarks, eventActorName, findingMonth, isCollectedClose, isSetupNoTank, lateSoftCutoff, monthHalves, monthOf, monthRange, monthStatus, monthSummary,
  normalizeStatus, objectionDeadline, type HalfState, type MonthInput,
} from "./month";
import type { FuelAuditMonthEvent } from "@/types/database";

const M = "2026-09";
let seq = 0;
function ev(kind: FuelAuditMonthEvent["kind"], at: string, extra: Partial<FuelAuditMonthEvent> = {}): FuelAuditMonthEvent {
  return {
    id: `e${++seq}`, organization_id: "o", month: `${M}-01`, kind, half: null, vehicle_id: null,
    reason_code: "manual", reason: "", details: {}, actor_id: "u", created_at: at, ...extra,
  };
}
const half = (n: 1 | 2, extra: Partial<HalfState> = {}): HalfState => ({
  half: n, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: null, ...extra,
});
function input(extra: Partial<MonthInput> = {}): MonthInput {
  return {
    month: M, today: "2026-10-12", auditStart: "2026-01", reconcile: true, events: [],
    halves: [half(1), half(2)], txCount: 10, findings: [], vehicles: [], ...extra,
  };
}
const finding = (extra: Record<string, unknown> = {}) => ({
  id: "f", rule: "A1", severity: "hard" as const, status: "open" as const, resolved_gone: false,
  status_by: null, status_at: null, first_seen_at: "2026-09-10T00:00:00Z", ...extra,
});
const status = (i: MonthInput) => monthStatus(i, monthSummary(i));

describe("мелкие функции", () => {
  it("monthOf — по первым 7 символам", () => expect(monthOf("2026-09-30T23:50")).toBe("2026-09"));
  it("monthHalves — две половины", () =>
    expect(monthHalves("2026-09")).toEqual([{ from: "2026-09-01", to: "2026-09-15" }, { from: "2026-09-16", to: "2026-09-30" }]));
  it("monthHalves — февраль", () => expect(monthHalves("2026-02")[1].to).toBe("2026-02-28"));
  it("monthHalves — високосный февраль", () => expect(monthHalves("2028-02")[1].to).toBe("2028-02-29"));
  it("normalizeStatus: explained и checked → ok", () => {
    expect(normalizeStatus("explained")).toBe("ok");
    expect(normalizeStatus("checked")).toBe("ok");
    expect(normalizeStatus("violation")).toBe("violation");
    expect(normalizeStatus("open")).toBe("open");
  });
  it("isSetupNoTank — по details.reason", () => {
    expect(isSetupNoTank({ details: { reason: "no_tank" } })).toBe(true);
    expect(isSetupNoTank({ details: {} })).toBe(false);
  });
  it("findingMonth: заправка — по её времени, период — по period_from, no_tank — null", () => {
    expect(findingMonth({ subject_kind: "transaction", period_from: null, details: {} }, "2026-09-30T23:50")).toBe("2026-09");
    expect(findingMonth({ subject_kind: "transaction", period_from: null, details: {} }, null)).toBeNull();
    expect(findingMonth({ subject_kind: "vehicle_period", period_from: "2026-08-16", details: {} }, null)).toBe("2026-08");
    expect(findingMonth({ subject_kind: "vehicle_period", period_from: "2026-08-16", details: { reason: "no_tank" } }, null)).toBeNull();
  });
  it("findingMonth: заправку удалили (ссылка погасла) — месяц по period_from находки", () => {
    const f = { subject_kind: "transaction" as const, period_from: "2026-09-30", details: {} };
    expect(findingMonth(f, null)).toBe("2026-09");
    // Время заправки, если оно есть, важнее: 30.09 23:50 — сентябрь, что бы ни стояло в периоде.
    expect(findingMonth({ ...f, period_from: "2026-10-01" }, "2026-09-30T23:50")).toBe("2026-09");
  });
  it("monthRange — от новых к старым", () =>
    expect(monthRange("2025-11", "2026-02")).toEqual(["2026-02", "2026-01", "2025-12", "2025-11"]));
  it("monthRange — один месяц", () => expect(monthRange("2026-09", "2026-09")).toEqual(["2026-09"]));
  it("objectionDeadline — самая поздняя дата счёта + 30 дней", () => {
    expect(objectionDeadline([half(1, { invoiceDate: "2026-09-18" }), half(2, { invoiceDate: "2026-10-02" })])).toBe("2026-11-01");
    expect(objectionDeadline([half(1), half(2)])).toBeNull();
  });
});

describe("activeMarks", () => {
  it("исключение и возврат машины: действует последнее событие, порядок на входе не важен", () => {
    const m = activeMarks([
      ev("vehicle_included", "2026-10-02T10:00:00Z", { vehicle_id: "v1" }),
      ev("vehicle_excluded", "2026-10-01T10:00:00Z", { vehicle_id: "v1" }),
      ev("vehicle_excluded", "2026-10-01T11:00:00Z", { vehicle_id: "v2" }),
    ]);
    expect([...m.excludedVehicles.keys()]).toEqual(["v2"]);
  });
  it("принятие половины и его отмена", () => {
    const m = activeMarks([
      ev("half_unaccepted", "2026-10-02T10:00:00Z", { half: 1 }),
      ev("half_accepted", "2026-10-01T10:00:00Z", { half: 1 }),
      ev("half_accepted", "2026-10-01T10:00:00Z", { half: 2 }),
    ]);
    expect([...m.acceptedHalves.keys()]).toEqual([2]);
  });
  it("два reopened подряд ничего не ломают", () => {
    const m = activeMarks([
      ev("reopened", "2026-10-03T10:00:00Z"), ev("reopened", "2026-10-02T10:00:00Z"), ev("closed", "2026-10-01T10:00:00Z"),
    ]);
    expect(m.everClosed).toBe(true);
    expect(m.lastClose?.created_at).toBe("2026-10-01T10:00:00Z");
    expect(m.lastCloseOrReopen?.kind).toBe("reopened");
  });
  describe("итог собран позже закрытия", () => {
    const events = [
      ev("closed", "2026-11-02T10:00:00Z"),
      ev("closed", "2026-11-09T10:00:00Z", { details: { collected: true } }),
    ];
    it("не двигает момент закрытия", () => {
      const marks = activeMarks(events);
      expect(marks.lastClose?.created_at).toBe("2026-11-02T10:00:00Z");
      expect(marks.lastCloseOrReopen?.kind).toBe("closed");
      expect(marks.everClosed).toBe(true);
    });
    it("мягкая находка между закрытием и сбором остаётся «после закрытия»", () => {
      expect(lateSoftCutoff(activeMarks(events))).toBe("2026-11-02T10:00:00Z");
    });
    it("isCollectedClose узнаёт только closed с collected = true", () => {
      expect(isCollectedClose(events[1])).toBe(true);
      expect(isCollectedClose(events[0])).toBe(false);
      expect(isCollectedClose({ kind: "reopened", details: { collected: true } })).toBe(false);
      expect(isCollectedClose({ kind: "closed" })).toBe(false);
    });
  });
  it("пустой журнал", () => {
    const m = activeMarks([]);
    expect(m.everClosed).toBe(false);
    expect(m.lastClose).toBeNull();
    expect(m.lastCloseOrReopen).toBeNull();
  });
});

describe("monthStatus", () => {
  it("месяц не закончился → running (в последний день ещё идёт)", () => {
    expect(status(input({ today: "2026-09-30" }))).toBe("running");
  });
  it("первый день после месяца — уже не running", () => {
    expect(status(input({ today: "2026-10-01" }))).toBe("ready");
  });
  it("раньше месяца начала аудита → before_start (раньше «идёт»)", () => {
    expect(status(input({ month: "2026-08", today: "2026-10-01", auditStart: "2026-09" }))).toBe("before_start");
  });
  it("до начала аудита побеждает «идёт месяц» (строка 1 раньше строки 2)", () => {
    expect(status(input({ month: "2026-08", auditStart: "2026-09", today: "2026-08-20" }))).toBe("before_start");
  });
  it("закрыт, но месяц ещё идёт → running (строка 2 раньше 3–4)", () => {
    expect(status(input({ today: "2026-09-30", events: [ev("closed", "2026-09-29T10:00:00Z")] }))).toBe("running");
  });
  it("закрыт, заправок и находок нет, left 0 → closed, не empty (строка 4 раньше 5)", () => {
    const i = input({
      txCount: 0, reconcile: false, findings: [],
      halves: [half(1, { hasInvoice: false }), half(2, { hasInvoice: false })],
      events: [ev("closed", "2026-10-01T10:00:00Z")],
    });
    expect(status(i)).toBe("closed");
  });
  it("закрыт и left 0 → closed", () => {
    expect(status(input({ events: [ev("closed", "2026-10-01T10:00:00Z")] }))).toBe("closed");
  });
  it("закрыт, reopened нет, left 2 → reopened", () => {
    const i = input({
      events: [ev("closed", "2026-10-01T10:00:00Z")],
      findings: [finding({ id: "a" }), finding({ id: "b" })],
    });
    expect(monthSummary(i).left).toBe(2);
    expect(status(i)).toBe("reopened");
  });
  it("закрыт, потом reopened, left 0 → reopened", () => {
    expect(status(input({ events: [ev("closed", "2026-10-01T10:00:00Z"), ev("reopened", "2026-10-02T10:00:00Z")] }))).toBe("reopened");
  });
  it("закрыт, reopened, закрыт снова, left 0 → closed", () => {
    expect(status(input({
      events: [ev("closed", "2026-10-01T10:00:00Z"), ev("reopened", "2026-10-02T10:00:00Z"), ev("closed", "2026-10-03T10:00:00Z")],
    }))).toBe("closed");
  });
  it("сверка выключена, счетов нет, left 0 → ready, не waiting_invoice", () => {
    const i = input({
      reconcile: false,
      halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2, { hasInvoice: false, matches: false, netDiff: null })],
    });
    expect(monthSummary(i).waitingInvoice).toBe(false);
    expect(status(i)).toBe("ready");
  });
  it("сверка включена, счёта нет → waiting_invoice", () => {
    const i = input({ halves: [half(1), half(2, { hasInvoice: false, matches: false, netDiff: null })] });
    expect(status(i)).toBe("waiting_invoice");
  });
  it("«счёта не будет» снимает ожидание", () => {
    const i = input({
      halves: [half(1), half(2, { hasInvoice: false, matches: false, netDiff: null })],
      events: [ev("half_accepted", "2026-10-02T10:00:00Z", { half: 2, details: { no_invoice: true } })],
    });
    expect(monthSummary(i).waitingInvoice).toBe(false);
    expect(status(i)).toBe("ready");
  });
  it("нет заправок, счетов и находок → empty", () => {
    const i = input({ txCount: 0, halves: [half(1, { hasInvoice: false }), half(2, { hasInvoice: false })] });
    expect(status(i)).toBe("empty");
  });
  it("нет заправок, одна открытая hard-находка → in_work", () => {
    const i = input({
      txCount: 0, reconcile: false,
      halves: [half(1, { hasInvoice: false }), half(2, { hasInvoice: false })],
      findings: [finding()],
    });
    expect(status(i)).toBe("in_work");
  });
  it("есть хвосты → in_work, нет → ready", () => {
    expect(status(input({ findings: [finding()] }))).toBe("in_work");
    expect(status(input())).toBe("ready");
  });
});

describe("monthSummary", () => {
  it("шаг 1: счёт не сходится → единица", () => {
    const i = input({ halves: [half(1, { matches: false, netDiff: 12.4 }), half(2)] });
    expect(monthSummary(i).step1).toBe(1);
  });
  it("принятие с net_diff 12.4 при текущем 12.4 → половина не в step1", () => {
    const i = input({
      halves: [half(1, { matches: false, netDiff: 12.4 }), half(2)],
      events: [ev("half_accepted", "2026-10-02T10:00:00Z", { half: 1, details: { net_diff: 12.4 } })],
    });
    expect(monthSummary(i).step1).toBe(0);
  });
  it("принятие с net_diff 12.4 при текущем 30 → половина в step1", () => {
    const i = input({
      halves: [half(1, { matches: false, netDiff: 30 }), half(2)],
      events: [ev("half_accepted", "2026-10-02T10:00:00Z", { half: 1, details: { net_diff: 12.4 } })],
    });
    expect(monthSummary(i).step1).toBe(1);
  });
  it("принятие «счёта не будет» гаснет, когда счёт появился и не сходится", () => {
    const i = input({
      halves: [half(1, { matches: false, netDiff: 5 }), half(2)],
      events: [ev("half_accepted", "2026-10-02T10:00:00Z", { half: 1, details: { no_invoice: true } })],
    });
    expect(monthSummary(i).step1).toBe(1);
  });
  it("отменённое принятие не действует", () => {
    const i = input({
      halves: [half(1, { matches: false, netDiff: 12.4 }), half(2)],
      events: [
        ev("half_accepted", "2026-10-02T10:00:00Z", { half: 1, details: { net_diff: 12.4 } }),
        ev("half_unaccepted", "2026-10-03T10:00:00Z", { half: 1 }),
      ],
    });
    expect(monthSummary(i).step1).toBe(1);
  });
  it("сверка выключена → шага 1 нет", () => {
    const i = input({ reconcile: false, halves: [half(1, { matches: false, netDiff: 9 }), half(2, { hasInvoice: false })] });
    expect(monthSummary(i).step1).toBe(0);
  });
  it("шаг 2 — открытые A9, шаг 4 — hard/soft кроме A9; info и resolved_gone не считаются", () => {
    const s = monthSummary(input({
      findings: [
        finding({ id: "1", rule: "A9" }),
        finding({ id: "2", rule: "A1" }),
        finding({ id: "3", rule: "A2", severity: "soft" }),
        finding({ id: "4", rule: "N", severity: "info" }),
        finding({ id: "5", rule: "A1", resolved_gone: true }),
        finding({ id: "6", rule: "A1", status: "ok" }),
        finding({ id: "7", rule: "A1", status: "explained" }),
      ],
    }));
    expect(s.step2).toBe(1);
    expect(s.step4).toBe(2);
    expect(s.left).toBe(3);
  });
  it("шаг 3: показание 12.10 при месяце 2026-09 → не в step3", () => {
    const s = monthSummary(input({ vehicles: [{ id: "v", lastOdometerAt: "2026-10-12T09:00", hasTwoPoints: true }] }));
    expect(s.step3).toBe(0);
  });
  it("шаг 3: показание 20.09 (раньше 23.09) → в step3", () => {
    const s = monthSummary(input({ vehicles: [{ id: "v", lastOdometerAt: "2026-09-20T09:00", hasTwoPoints: true }] }));
    expect(s.step3).toBe(1);
  });
  it("шаг 3: граница — 23.09 годится, 22.09 нет; без показаний — считается", () => {
    const at = (d: string | null) => monthSummary(input({ vehicles: [{ id: "v", lastOdometerAt: d, hasTwoPoints: true }] })).step3;
    expect(at("2026-09-23T00:00")).toBe(0);
    expect(at("2026-09-22T23:59")).toBe(1);
    expect(at(null)).toBe(1);
  });
  it("шаг 3: машина вне аудита не считается; расход без двух точек — в noConsumption", () => {
    const s = monthSummary(input({
      vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: false }, { id: "v2", lastOdometerAt: "2026-09-30T00:00", hasTwoPoints: false }],
      events: [ev("vehicle_excluded", "2026-10-01T10:00:00Z", { vehicle_id: "v1" })],
    }));
    expect(s.step3).toBe(0);
    expect(s.noConsumption).toBe(1);
  });
  it("мягкая после закрытия: soft, status_by null, first_seen позже closed → lateSoft, не step4", () => {
    const s = monthSummary(input({
      events: [ev("closed", "2026-10-01T10:00:00Z")],
      findings: [finding({ severity: "soft", first_seen_at: "2026-10-05T00:00:00Z" })],
    }));
    expect(s.lateSoft).toBe(1);
    expect(s.step4).toBe(0);
  });
  it("мягкая после закрытия: срабатывает и по status_at", () => {
    const s = monthSummary(input({
      events: [ev("closed", "2026-10-01T10:00:00Z")],
      findings: [finding({ severity: "soft", status_at: "2026-10-05T00:00:00Z" })],
    }));
    expect(s.lateSoft).toBe(1);
  });
  it("то же с hard → step4", () => {
    const s = monthSummary(input({
      events: [ev("closed", "2026-10-01T10:00:00Z")],
      findings: [finding({ severity: "hard", first_seen_at: "2026-10-05T00:00:00Z" })],
    }));
    expect(s.lateSoft).toBe(0);
    expect(s.step4).toBe(1);
  });
  it("soft, возвращён человеком (status_by задан) после closed → step4", () => {
    const s = monthSummary(input({
      events: [ev("closed", "2026-10-01T10:00:00Z")],
      findings: [finding({ severity: "soft", status_by: "u1", status_at: "2026-10-05T00:00:00Z" })],
    }));
    expect(s.lateSoft).toBe(0);
    expect(s.step4).toBe(1);
  });
  it("месяц открыли снова: мягкая, появившаяся после закрытия, снова идёт в счёт (step4)", () => {
    const soft = finding({ severity: "soft", first_seen_at: "2026-10-05T00:00:00Z" });
    const closedOnly = monthSummary(input({ events: [ev("closed", "2026-10-01T10:00:00Z")], findings: [soft] }));
    expect([closedOnly.step4, closedOnly.lateSoft]).toEqual([0, 1]);
    const reopened = monthSummary(input({
      events: [ev("closed", "2026-10-01T10:00:00Z"), ev("reopened", "2026-10-08T10:00:00Z")],
      findings: [soft],
    }));
    expect([reopened.step4, reopened.lateSoft]).toEqual([1, 0]);
  });
  it("lateSoftCutoff: момент закрытия только пока месяц закрыт сейчас", () => {
    expect(lateSoftCutoff(activeMarks([]))).toBeNull();
    expect(lateSoftCutoff(activeMarks([ev("closed", "2026-10-01T10:00:00Z")]))).toBe("2026-10-01T10:00:00Z");
    expect(lateSoftCutoff(activeMarks([ev("closed", "2026-10-01T10:00:00Z"), ev("reopened", "2026-10-08T10:00:00Z")]))).toBeNull();
    expect(lateSoftCutoff(activeMarks([
      ev("closed", "2026-10-01T10:00:00Z"), ev("reopened", "2026-10-08T10:00:00Z"), ev("closed", "2026-10-09T10:00:00Z"),
    ]))).toBe("2026-10-09T10:00:00Z");
  });
  it("месяц не закрывали: мягкая находка — обычный step4", () => {
    const s = monthSummary(input({ findings: [finding({ severity: "soft", first_seen_at: "2026-10-05T00:00:00Z" })] }));
    expect(s.lateSoft).toBe(0);
    expect(s.step4).toBe(1);
  });
});

describe("eventActorName — чьё имя стоит под событием журнала", () => {
  const names = new Map([["u1", "Анна Иванова"]]);
  it("автор в команде — имя из команды, даже если в событии записано прежнее", () => {
    expect(eventActorName({ actor_id: "u1", details: { actor_name: "Анна Петрова" } }, names)).toBe("Анна Иванова");
  });
  it("автор ушёл из команды — имя, записанное базой при событии", () => {
    expect(eventActorName({ actor_id: "u2", details: { actor_name: " Пётр Сидоров " } }, names)).toBe("Пётр Сидоров");
  });
  it("аккаунт удалён (actor_id погас) — имя из события остаётся", () => {
    expect(eventActorName({ actor_id: null, details: { actor_name: "Пётр Сидоров" } }, names)).toBe("Пётр Сидоров");
  });
  it("ни в команде, ни в событии — null: подпись «бывший сотрудник» ставит экран", () => {
    expect(eventActorName({ actor_id: "u2", details: {} }, names)).toBeNull();
    expect(eventActorName({ actor_id: "u2", details: { actor_name: "   " } }, names)).toBeNull();
    expect(eventActorName({ actor_id: null, details: { actor_name: 7 } }, names)).toBeNull();
    expect(eventActorName({ actor_id: "u2", details: null as never }, names)).toBeNull();
  });
  it("события нет — null", () => {
    expect(eventActorName(null, names)).toBeNull();
    expect(eventActorName(undefined, names)).toBeNull();
  });
});
