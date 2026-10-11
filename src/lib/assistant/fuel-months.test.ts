// list_fuel_audit_months: статусы месяцев аудита топлива для ассистента.
//
// Загрузчик месяцев читает служебным ключом по всей компании (month-server.ts), поэтому
// главное здесь — порядок: сначала право, потом чтение. Без права на топливо или с
// выключенным ИИ загрузчик не должен быть вызван вовсе.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { MonthView } from "@/lib/fuel-audit/month-server";

const loadMonthViews = vi.fn();
const auditStartMonth = vi.fn();
vi.mock("@/lib/fuel-audit/month-server", () => ({
  loadMonthViews: (...a: unknown[]) => loadMonthViews(...a),
  auditStartMonth: (...a: unknown[]) => auditStartMonth(...a),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/i18n/datetime", async (orig) => ({
  ...(await orig<typeof import("@/lib/i18n/datetime")>()),
  todayIn: () => "2026-10-11",
}));

import { TOOLS, filterTools } from "./tools";
import { executeReadTool, FUEL_MONTH_STATUS_MEANING, type ReadToolContext } from "./execute";

const viewer = {
  organization: { id: "depot", timezone: "Europe/Berlin", parent_id: "head" },
  membership: { id: "m1", is_owner: false, module_access: { fuel: "view" } },
  isPlatformAdmin: false,
  userId: "u1",
};
const ctx = (over: Partial<ReadToolContext> = {}): ReadToolContext => ({
  access: { fuel: "view" },
  adminBypass: false,
  userId: "u1",
  aiAccess: true,
  viewer,
  ...over,
});

function view(month: string, over: Partial<MonthView> = {}): MonthView {
  return {
    month,
    input: {} as MonthView["input"],
    summary: { step1: 0, step2: 0, step3: 0, step4: 0, left: 0, lateSoft: 0, noConsumption: 0, waitingInvoice: false },
    status: "ready",
    deadline: null,
    closedBy: null,
    closedAt: null,
    reopenEvent: null,
    ...over,
  };
}

beforeEach(() => {
  loadMonthViews.mockReset();
  auditStartMonth.mockReset();
});

describe("list_fuel_audit_months — кому доступен", () => {
  const names = (access: Parameters<typeof filterTools>[1]) => filterTools(TOOLS, access, false).map((t) => t.name);

  it("чтение топлива открывает инструмент, чужой модуль — нет", () => {
    expect(names({ fuel: "view" })).toContain("list_fuel_audit_months");
    expect(names({ fleet: "edit" })).not.toContain("list_fuel_audit_months");
    expect(TOOLS.find((t) => t.name === "list_fuel_audit_months")?.mode).toBe("read");
  });

  it("месячной записи топлива и обзора по ней у ассистента больше нет", () => {
    expect(TOOLS.some((t) => t.name === "propose_add_fuel_entry")).toBe(false);
    expect(TOOLS.some((t) => t.name === "list_fuel_overview")).toBe(false);
  });
});

describe("list_fuel_audit_months — право раньше чтения", () => {
  it("без права на топливо: отказ, служебный загрузчик не вызван", async () => {
    const r = await executeReadTool("list_fuel_audit_months", {}, "depot", ctx({ access: { fleet: "edit" } }));
    expect(r).toEqual({ ok: true, json: { error: "module_forbidden", module: "fuel" } });
    expect(auditStartMonth).not.toHaveBeenCalled();
    expect(loadMonthViews).not.toHaveBeenCalled();
  });

  it("ИИ выключен человеку (или вызывающий не подтвердил доступ): отказ без чтения", async () => {
    for (const aiAccess of [false, undefined]) {
      const r = await executeReadTool("list_fuel_audit_months", {}, "depot", ctx({ aiAccess }));
      expect(r).toEqual({ ok: false, error: "forbidden" });
    }
    expect(auditStartMonth).not.toHaveBeenCalled();
    expect(loadMonthViews).not.toHaveBeenCalled();
  });

  it("без контекста и без сессии — отказ без чтения", async () => {
    expect((await executeReadTool("list_fuel_audit_months", {}, "depot")).ok).toBe(false);
    expect((await executeReadTool("list_fuel_audit_months", {}, "depot", ctx({ viewer: undefined }))).ok).toBe(false);
    expect(loadMonthViews).not.toHaveBeenCalled();
  });

  it("организация берётся из сессии, а не из аргумента вызова", async () => {
    auditStartMonth.mockResolvedValue("2026-09");
    loadMonthViews.mockResolvedValue([]);
    await executeReadTool("list_fuel_audit_months", {}, "чужая", ctx());
    expect(auditStartMonth).toHaveBeenCalledWith("depot");
    expect(loadMonthViews.mock.calls[0][0]).toBe("depot");
  });

  it("админ фирмы проходит без строки fuel в правах", async () => {
    auditStartMonth.mockResolvedValue(null);
    const r = await executeReadTool("list_fuel_audit_months", {}, "depot", ctx({ access: {}, adminBypass: true }));
    expect(r.ok).toBe(true);
    expect(auditStartMonth).toHaveBeenCalled();
  });
});

describe("list_fuel_audit_months — что отдаёт", () => {
  it("месяцы от начала аудита до текущего, новые сверху, со статусом и пояснением", async () => {
    auditStartMonth.mockResolvedValue("2026-09");
    loadMonthViews.mockImplementation(async (_org: string, _tz: string, months: string[]) =>
      months.map((m) =>
        m === "2026-10"
          ? view(m, { status: "running" })
          : view(m, {
              status: "reopened",
              summary: { step1: 1, step2: 0, step3: 2, step4: 3, left: 6, lateSoft: 1, noConsumption: 0, waitingInvoice: false },
              deadline: "2026-11-02",
              closedBy: "Anna Schmidt",
              closedAt: "2026-10-05T22:30:00.000Z",
              reopenEvent: { reason_code: "new_invoice", reason: "" } as MonthView["reopenEvent"],
            }),
      ));
    const r = await executeReadTool("list_fuel_audit_months", {}, "depot", ctx());
    expect(loadMonthViews).toHaveBeenCalledWith("depot", "Europe/Berlin", ["2026-10", "2026-09"]);
    expect(r.ok).toBe(true);
    const json = (r as { ok: true; json: { auditStart: string; months: Record<string, unknown>[] } }).json;
    expect(json.auditStart).toBe("2026-09");
    expect(json.months.map((m) => m.month)).toEqual(["2026-10", "2026-09"]);
    expect(json.months[0]).toMatchObject({ status: "running", meaning: FUEL_MONTH_STATUS_MEANING.running, closedBy: null, closedOn: null });
    expect(json.months[1]).toMatchObject({
      status: "reopened",
      meaning: FUEL_MONTH_STATUS_MEANING.reopened,
      left: 6,
      leftBySteps: { invoices: 1, binding: 0, mileage: 2, findings: 3 },
      appearedAfterClosing: 1,
      closedBy: "Anna Schmidt",
      // 05.10 22:30 UTC — по Берлину уже 06.10: дата закрытия отдаётся в поясе фирмы.
      closedOn: "2026-10-06",
      objectionDeadline: "2026-11-02",
      reopenedBecause: "new_invoice",
    });
  });

  it("пояснение человека к «открыт снова» уходит модели обрезанным до 200 знаков", async () => {
    auditStartMonth.mockResolvedValue("2026-09");
    loadMonthViews.mockImplementation(async (_o: string, _t: string, months: string[]) =>
      months.map((m) => view(m, { status: "reopened", reopenEvent: { reason_code: "manual", reason: "я".repeat(500) } as MonthView["reopenEvent"] })));
    const r = await executeReadTool("list_fuel_audit_months", {}, "depot", ctx());
    const first = (r as { ok: true; json: { months: { reopenNote: string }[] } }).json.months[0];
    expect(first.reopenNote).toHaveLength(200);
  });

  it("не больше двенадцати последних месяцев", async () => {
    auditStartMonth.mockResolvedValue("2024-01");
    loadMonthViews.mockImplementation(async (_o: string, _t: string, months: string[]) => months.map((m) => view(m)));
    const r = await executeReadTool("list_fuel_audit_months", {}, "depot", ctx());
    const months = loadMonthViews.mock.calls[0][2] as string[];
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2026-10");
    expect(months[11]).toBe("2025-11");
    expect((r as { ok: true; json: { months: unknown[] } }).json.months).toHaveLength(12);
  });

  it("аудит ещё не начат (нет заправок и настройки): пустой список с пояснением, без чтения месяцев", async () => {
    auditStartMonth.mockResolvedValue(null);
    const r = await executeReadTool("list_fuel_audit_months", {}, "depot", ctx());
    expect(r).toMatchObject({ ok: true, json: { auditStart: null, months: [] } });
    expect(loadMonthViews).not.toHaveBeenCalled();
  });

  it("начало аудита в будущем: месяцев нет", async () => {
    auditStartMonth.mockResolvedValue("2026-12");
    const r = await executeReadTool("list_fuel_audit_months", {}, "depot", ctx());
    expect(r).toMatchObject({ ok: true, json: { auditStart: "2026-12", months: [] } });
    expect(loadMonthViews).not.toHaveBeenCalled();
  });

  it("у каждого статуса есть пояснение", () => {
    for (const s of ["before_start", "running", "reopened", "closed", "empty", "waiting_invoice", "in_work", "ready"] as const) {
      expect(FUEL_MONTH_STATUS_MEANING[s].length).toBeGreaterThan(10);
    }
  });
});
