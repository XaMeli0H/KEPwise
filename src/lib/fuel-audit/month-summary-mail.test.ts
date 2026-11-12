import { afterEach, describe, expect, it, vi } from "vitest";
import {
  eventsBeforeClosing, keepMailAlive, mailOutcome, mailRecipientIds, MAIL_WAIT_MS, REPORT_WAIT_MS, replacedSummary, RESEND_WAIT_MS, resendMailResult, resendNotice, withTimeout,
} from "./month-summary-mail";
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

describe("повторная отправка: срок и события до закрытия", () => {
  it("срок ожидания повторной отправки — 30 с, дольше срока закрытия", () => {
    expect(RESEND_WAIT_MS).toBe(30_000);
    expect(RESEND_WAIT_MS).toBeGreaterThan(MAIL_WAIT_MS);
  });

  const row = (id: string, at: string, kind: "closed" | "reopened", reason: string, details: Record<string, unknown> = {}) =>
    ({ id, kind, created_at: at, reason, reason_code: "manual", details });
  const close = (id: string, at: string, summary?: MonthSummarySnapshot) => row(id, at, "closed", "", summary ? { summary } : {});

  it("первое закрытие: до него ничего — заменённого итога нет", () => {
    const first = close("c1", STAMPS.t1, snapA);
    expect(replacedSummary(eventsBeforeClosing([first], first))).toBeNull();
  });

  it("закрыт → открыт → закрыт: находится прежний снимок и событие открытия", () => {
    const c1 = close("c1", STAMPS.t1, snapA);
    const r = row("r1", STAMPS.t2, "reopened", "новый счёт");
    const c2 = close("c2", STAMPS.t3, snap(2000, 5));
    const before = eventsBeforeClosing([c2, r, c1], c2);
    expect(before.map((e) => e.id)).toEqual(["c1", "r1"]);
    expect(replacedSummary(before)).toMatchObject({ spentNet: 1000, violations: 3, reopen: { reason: "новый счёт" }, signedAt: STAMPS.t1 });
  });

  it("открытие ПОСЛЕ этого закрытия не учитывается, равные времена — по id", () => {
    const c1 = close("c1", STAMPS.t1, snapA);
    const c2 = close("c2", STAMPS.t2, snap(2000, 5));
    const later = row("r9", STAMPS.t3, "reopened", "позже");
    expect(eventsBeforeClosing([c1, c2, later], c2).map((e) => e.id)).toEqual(["c1"]);
    const same = close("b", STAMPS.t1, snapA);
    const same2 = close("c", STAMPS.t1, snapA);
    expect(eventsBeforeClosing([same2, same], same2).map((e) => e.id)).toEqual(["b"]);
  });
});

describe("resendNotice — что сказать после «Отправить ещё раз»", () => {
  it("ушли все — ok", () => {
    expect(resendNotice({ ok: true, mail: "sent", delivered: 2, total: 2 })).toEqual({ kind: "ok", key: "fuelSumMailSentAll" });
  });
  it("ушла часть — warn с числами", () => {
    expect(resendNotice({ ok: true, mail: "partial", delivered: 1, total: 3 })).toEqual({
      kind: "warn", key: "fuelSumMailSentPart", vars: { n: "1", m: "3" },
    });
  });
  it("слать некому — warn", () => {
    expect(resendNotice({ ok: true, mail: "skipped" })).toEqual({ kind: "warn", key: "fuelSumMailNobody" });
  });
  it("почта отказала — error", () => {
    expect(resendNotice({ ok: true, mail: "failed" })).toEqual({ kind: "error", key: "fuelSumMailFailed" });
  });
  it("не уложились в срок — warn", () => {
    expect(resendNotice({ ok: true, mail: "late" })).toEqual({ kind: "warn", key: "fuelSumMailLate" });
  });
  it("у месяца нет итога — error кодом действия", () => {
    expect(resendNotice({ ok: false, error: "fuelSumPdfNone" })).toEqual({ kind: "error", key: "fuelSumPdfNone", viaTError: true });
  });
  it("отказ без кода и ответ без исхода — общий error", () => {
    expect(resendNotice({ ok: false })).toEqual({ kind: "error", key: "error", viaTError: true });
    expect(resendNotice({ ok: true })).toEqual({ kind: "error", key: "fuelSumMailFailed" });
  });
});

describe("resendMailResult", () => {
  it("исход рассылки → ответ действия", () => {
    expect(resendMailResult({ outcome: "sent", delivered: 2, total: 2 })).toEqual({ ok: true, mail: "sent", delivered: 2, total: 2 });
    expect(resendMailResult({ outcome: "sent", delivered: 1, total: 2 })).toEqual({ ok: true, mail: "partial", delivered: 1, total: 2 });
    expect(resendMailResult({ outcome: "skipped", delivered: 0, total: 0 })).toEqual({ ok: true, mail: "skipped" });
    expect(resendMailResult({ outcome: "failed", delivered: 0, total: 2 })).toEqual({ ok: true, mail: "failed" });
  });
});
