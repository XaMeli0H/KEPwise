import { describe, expect, it } from "vitest";
import { applyDismissals } from "./dismiss";
import { buildBellInput, fuelBellWindow, fuelMonthReminders, mayReceiveFuelAuditReminder } from "./fuel-month-block";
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
    expect(r).toMatchObject({ key: "fuel-audit-months-2026-09-1", category: "fuel_audit", href: "/fuel/audit", actionRequired: false });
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

describe("ключ строки несёт состояние", () => {
  const row = (months: BellMonth[], today: string) => fuelMonthReminders({ months, reconcile: true }, today)[0];
  it("скрытая обычная строка не прячет жёлтую, другой месяц и другое число", () => {
    const info = row([m({})], "2026-10-20");
    const hidden = [{ reminder_key: info.key, expires_on: "2026-12-01" }];
    const warn = row([m({ deadline: "2026-10-30" })], "2026-10-24");
    const other = row([m({ month: "2026-08" })], "2026-10-20");
    const two = row([m({}), m({ month: "2026-08" })], "2026-10-20");
    expect(warn.key).toBe(`${info.key}-warn`);
    for (const r of [warn, other, two]) expect(applyDismissals([r], hidden, "2026-10-20")).toHaveLength(1);
    expect(applyDismissals([info], hidden, "2026-10-20")).toHaveLength(0);
    expect(info.key.startsWith("fuel-audit-")).toBe(true);
  });
});

describe("buildBellInput — раскладка по месяцам", () => {
  const ev = (kind: string, created_at: string) =>
    ({ id: created_at, month: "2026-09-01", kind, half: null, vehicle_id: null, created_at }) as never;
  const wide = ["2026-09", "2026-08"];
  it("половины делятся по 15-му, дата счёта — из объекта и массива, срок = самая поздняя + 30", () => {
    const r = buildBellInput({
      wide, startMonth: null, reconcile: true, events: [], txExists: [false, false],
      invoices: [
        { period_from: "2026-09-01", fuel_invoice_parts: [{ fuel_statements: { invoice_date: "2026-09-18" } }] },
        { period_from: "2026-09-16", fuel_invoice_parts: [{ fuel_statements: [{ invoice_date: "2026-10-03" }, { invoice_date: null }] }] },
      ],
    });
    expect(r.months[0]).toMatchObject({ month: "2026-09", hasBothInvoices: true, deadline: "2026-11-02", hasData: true, closed: false });
  });
  it("одна половина — не оба счёта; ручной итог без дат — срока нет", () => {
    const r = buildBellInput({
      wide, startMonth: null, reconcile: true, events: [], txExists: [false, false],
      invoices: [{ period_from: "2026-09-15", fuel_invoice_parts: null }],
    });
    expect(r.months[0]).toMatchObject({ hasBothInvoices: false, deadline: null });
  });
  it("hasData: заправки или счёт; пустой месяц — нет", () => {
    const r = buildBellInput({ wide, startMonth: null, reconcile: false, events: [], invoices: [], txExists: [true, false] });
    expect(r.months.map((x) => x.hasData)).toEqual([true, false]);
    expect(r.reconcile).toBe(false);
  });
  it("closed — по последнему событию; месяцы до начала аудита отброшены", () => {
    const closed = buildBellInput({ wide, startMonth: "2026-09", reconcile: true, invoices: [], txExists: [true, true],
      events: [ev("closed", "2026-10-01T10:00:00Z")] });
    expect(closed.months).toHaveLength(1);
    expect(closed.months[0].closed).toBe(true);
    const reopened = buildBellInput({ wide, startMonth: null, reconcile: true, invoices: [], txExists: [true, true],
      events: [ev("closed", "2026-10-01T10:00:00Z"), ev("reopened", "2026-10-02T10:00:00Z")] });
    expect(reopened.months[0].closed).toBe(false);
  });
});
