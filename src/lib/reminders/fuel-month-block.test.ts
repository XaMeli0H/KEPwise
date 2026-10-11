import { describe, expect, it } from "vitest";
import { fuelBellWindow, fuelMonthReminders, mayReceiveFuelAuditReminder } from "./fuel-month-block";
import { reminderTitle } from "./detail";
import type { BellMonth } from "@/lib/fuel-audit/month-bell";

const m = (over: Partial<BellMonth>): BellMonth => ({
  month: "2026-09", closed: false, hasBothInvoices: true, deadline: null, hasData: true, ...over,
});

describe("fuelBellWindow", () => {
  it("три последних завершённых месяца, новые первыми", () => {
    expect(fuelBellWindow("2026-10-11", null)).toEqual(["2026-09", "2026-08", "2026-07"]);
  });
  it("в январе окно переходит через год", () => {
    expect(fuelBellWindow("2027-01-05", null)).toEqual(["2026-12", "2026-11", "2026-10"]);
  });
  it("до начала аудита месяцы не берём", () => {
    expect(fuelBellWindow("2026-10-11", "2026-09")).toEqual(["2026-09"]);
  });
});

describe("fuelMonthReminders — одна строка на компанию", () => {
  it("нет данных или всё закрыто — пусто", () => {
    expect(fuelMonthReminders(null, "2026-10-20")).toEqual([]);
    expect(fuelMonthReminders({ months: [m({ closed: true })], reconcile: true }, "2026-10-20")).toEqual([]);
  });
  it("один месяц: ключ, ссылка, название месяца на языке зрителя", () => {
    const [r] = fuelMonthReminders({ months: [m({})], reconcile: true }, "2026-10-20");
    expect(r).toMatchObject({ key: "fuel-audit-months", category: "fuel_audit", href: "/fuel/audit", actionRequired: false });
    expect(reminderTitle(r, "ru")).toBe("Топливо: сентябрь 2026 г. не закрыт");
    expect(reminderTitle(r, "en")).toBe("Fuel: September 2026 not closed");
  });
  it("несколько месяцев — одна строка со счётом", () => {
    const rows = fuelMonthReminders({ months: [m({}), m({ month: "2026-08" })], reconcile: true }, "2026-10-20");
    expect(rows).toHaveLength(1);
    expect(reminderTitle(rows[0], "ru")).toBe("Топливо: не закрыто месяцев: 2");
  });
  it("за 7 дней до конца срока — требует решения", () => {
    const [r] = fuelMonthReminders({ months: [m({ deadline: "2026-10-30" })], reconcile: true }, "2026-10-24");
    expect(r.actionRequired).toBe(true);
  });
});

describe("mayReceiveFuelAuditReminder", () => {
  const v = (module_access: Record<string, string>, extra: object = {}) => ({
    isPlatformAdmin: false, membership: { is_owner: false, module_access }, ...extra,
  });
  it("только «Топливо: запись», владелец и админ", () => {
    expect(mayReceiveFuelAuditReminder(v({ fuel: "edit" }))).toBe(true);
    expect(mayReceiveFuelAuditReminder(v({ fuel: "view" }))).toBe(false);
    expect(mayReceiveFuelAuditReminder(v({ fleet: "edit" }))).toBe(false);
    expect(mayReceiveFuelAuditReminder(v({ admin: "edit" }))).toBe(true);
    expect(mayReceiveFuelAuditReminder({ isPlatformAdmin: false, membership: { is_owner: true } })).toBe(true);
  });
  it("платформа, без членства и подписка «только чтение» — нет", () => {
    expect(mayReceiveFuelAuditReminder({ isPlatformAdmin: true, membership: null })).toBe(false);
    expect(mayReceiveFuelAuditReminder({ isPlatformAdmin: false, membership: null })).toBe(false);
    expect(mayReceiveFuelAuditReminder(v({ fuel: "edit" }, { billing: { accessLevel: "read_only" } }))).toBe(false);
  });
});
