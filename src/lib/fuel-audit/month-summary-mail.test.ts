import { afterEach, describe, expect, it, vi } from "vitest";
import { keepMailAlive, mailOutcome, mailRecipientIds, MAIL_WAIT_MS, REPORT_WAIT_MS, replacedSummary, withTimeout } from "./month-summary-mail";
import { SUMMARY_VERSION, type MonthSummarySnapshot } from "./month-summary";

const m = (user_id: string, is_owner: boolean, is_active: boolean) => ({ user_id, is_owner, is_active });

function snap(spentNet: number, violations: number): MonthSummarySnapshot {
  return {
    v: SUMMARY_VERSION, month: "2026-10",
    money: {
      spentNet, liveFills: 10, unpricedFills: 0, priceSource: "invoice",
      violationNet: 0, violationFills: 0, violationLiters: 0, violationUnpricedFills: 0,
      overNorm: { liters: 0, vehicles: 0, estimateEur: null, unpricedFindings: 0 },
    },
    counts: { violations, peopleWithViolations: 0 },
    prevMonthHadSnapshot: false,
    people: [],
    outcome: { ok: 0, wrongVehicle: 0, violation: 0, byRule: [] },
    fleet: { product: "diesel", median: null, estimated: false, groups: [] },
    data: { objectionDeadline: null, noConsumption: 0, kmReadings: 0, kmPlanGapVehicles: 0, manualBound: 0, halves: [] },
    decisions: [],
  };
}
const snapA = snap(1000, 3);
const STAMPS: Record<string, string> = { t1: "2026-11-01T10:00:00Z", t2: "2026-11-02T10:00:00Z", t3: "2026-11-03T10:00:00Z" };
const ev = (id: string, kind: "closed" | "reopened", reason: string, details: Record<string, unknown>) =>
  ({ kind, created_at: STAMPS[id], reason, reason_code: "manual", details });
const closed = (id: string, summary?: MonthSummarySnapshot) => ev(id, "closed", "", summary ? { summary } : {});
const reopened = (id: string, reason: string) => ev(id, "reopened", reason, {});

describe("mailRecipientIds", () => {
  it("получатели — активные владельцы, без повторов", () => {
    expect(mailRecipientIds([m("u1", true, true), m("u1", true, true), m("u2", true, false), m("u3", false, true)])).toEqual(["u1"]);
    expect(mailRecipientIds([])).toEqual([]);
  });
  it("порядок первого появления сохраняется", () => {
    expect(mailRecipientIds([m("b", true, true), m("a", true, true), m("b", true, true)])).toEqual(["b", "a"]);
  });
});

describe("withTimeout", () => {
  afterEach(() => vi.useRealTimers());

  it("отдаёт запасное значение, если почта зависла", async () => {
    await expect(withTimeout(new Promise<string>(() => {}), 10, "failed")).resolves.toBe("failed");
  });
  it("отдаёт результат, если успели", async () => {
    await expect(withTimeout(Promise.resolve("sent"), 1000, "failed")).resolves.toBe("sent");
  });
  it("после результата таймер снят: ничто не висит", async () => {
    vi.useFakeTimers();
    await expect(withTimeout(Promise.resolve("sent"), 6000, "failed")).resolves.toBe("sent");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("onExpire зовётся только когда срок вышел", async () => {
    const expired = vi.fn();
    await withTimeout(Promise.resolve("sent"), 1000, "failed", expired);
    await withTimeout(new Promise<string>(() => {}), 10, "failed", expired);
    expect(expired).toHaveBeenCalledTimes(1);
  });
  it("после запасного значения поздний результат ничего не меняет", async () => {
    vi.useFakeTimers();
    let done: (v: string) => void = () => {};
    const p = withTimeout(new Promise<string>((r) => { done = r; }), 50, "failed");
    await vi.advanceTimersByTimeAsync(50);
    await expect(p).resolves.toBe("failed");
    done("sent");
    await expect(p).resolves.toBe("failed");
  });
});

describe("replacedSummary (события ДО текущей записи)", () => {
  const cause = (id: string, reason: string, reason_code = "manual", details: Record<string, unknown> = {}) =>
    ({ kind: "reopened", reason, reason_code, details, created_at: STAMPS[id] });

  it("закрыт со снимком, потом открыт вручную с причиной — событие открытия целиком", () => {
    expect(replacedSummary([closed("t1", snapA), reopened("t2", "новый счёт")])).toEqual({
      spentNet: 1000, violations: 3, reopen: cause("t2", "новый счёт"), signedAt: STAMPS.t1,
    });
  });
  it("системное открытие: без текста, с кодом и подробностями", () => {
    const sys = { kind: "reopened" as const, created_at: STAMPS.t2, reason: "", reason_code: "new_hard_findings", details: { count: 2 } };
    expect(replacedSummary([closed("t1", snapA), sys])?.reopen).toEqual(cause("t2", "", "new_hard_findings", { count: 2 }));
  });
  it("последнее закрытие без снимка (теперь собирают) — берём прежний снимок и открытие после него", () => {
    expect(replacedSummary([closed("t1", snapA), reopened("t2", "x"), closed("t3")])).toMatchObject({
      spentNet: 1000, violations: 3, reopen: { reason: "x" }, signedAt: STAMPS.t1,
    });
  });
  it("вернулся в работу без открытия в журнале — причины нет", () => {
    expect(replacedSummary([closed("t1", snapA)])).toEqual({ spentNet: 1000, violations: 3, reopen: null, signedAt: STAMPS.t1 });
  });
  it("причина — последнего открытия ПОСЛЕ прежнего закрытия, а не более раннего", () => {
    const r = replacedSummary([reopened("t1", "давнее"), closed("t2", snapA), reopened("t3", "свежее")]);
    expect(r?.reopen?.reason).toBe("свежее");
  });
  it("прежнего снимка нет — null", () => {
    expect(replacedSummary([])).toBeNull();
    expect(replacedSummary([closed("t1")])).toBeNull();
    expect(replacedSummary([reopened("t1", "x")])).toBeNull();
  });
  it("берёт самый поздний снимок из нескольких", () => {
    const snapB = snap(2000, 5);
    expect(replacedSummary([closed("t1", snapA), reopened("t2", "a"), closed("t3", snapB)])).toMatchObject({ spentNet: 2000, violations: 5, signedAt: STAMPS.t3, reopen: null });
  });
});

describe("mailOutcome", () => {
  it("нет получателей или адресов — skipped", () => expect(mailOutcome([])).toBe("skipped"));
  it("хоть одно ушло — sent", () => {
    expect(mailOutcome([true])).toBe("sent");
    expect(mailOutcome([false, true, false])).toBe("sent");
  });
  it("ни одно не ушло — failed", () => {
    expect(mailOutcome([false])).toBe("failed");
    expect(mailOutcome([false, false])).toBe("failed");
  });
});

describe("keepMailAlive (after после срока действия)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("платформе передаётся та же рассылка: опоздавшее письмо дойдёт и после ответа", async () => {
    const sending = Promise.resolve("sent" as const);
    const tasks: (() => Promise<unknown>)[] = [];
    keepMailAlive(sending, (task) => tasks.push(task));
    expect(tasks).toHaveLength(1);
    expect(tasks[0]()).toBe(sending);
  });

  it("after недоступен (вне запроса) — не бросает, строка в логе; срок ответа и результат прежние", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const sending = Promise.resolve("sent" as const);
    expect(() => keepMailAlive(sending, () => { throw new Error("`after` was called outside a request scope"); })).not.toThrow();
    expect(log).toHaveBeenCalledWith("[fuel-month] summary mail: not kept alive", "`after` was called outside a request scope");
    await expect(withTimeout(sending, MAIL_WAIT_MS, "failed" as const)).resolves.toBe("sent");
  });

  it("срок полного отчёта короче срока письма", () => {
    expect(REPORT_WAIT_MS).toBeLessThan(MAIL_WAIT_MS);
  });
});
