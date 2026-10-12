import { describe, expect, it } from "vitest";
import { monthSubline } from "./month-list";
import { tFormat } from "@/lib/i18n/messages";
import type { MonthView } from "@/lib/fuel-audit/month-server";
import type { FuelAuditMonthEvent } from "@/types/database";

const view = (over: Partial<MonthView> & { left?: number; lateSoft?: number; invoice1?: boolean }): MonthView =>
  ({
    month: "2026-09",
    input: { halves: [{ hasInvoice: over.invoice1 ?? false }, { hasInvoice: false }] },
    summary: { left: over.left ?? 0, lateSoft: over.lateSoft ?? 0 },
    status: "in_work",
    deadline: null,
    closedBy: null,
    closedAt: null,
    reopenEvent: null,
    ...over,
  }) as unknown as MonthView;

const TZ = "Europe/Berlin";
const TODAY = "2026-10-11";

describe("monthSubline", () => {
  it("открыт снова: причина и день события", () => {
    const ev = { reason_code: "new_invoice", reason: "", details: { doc_no: "RE-9" }, created_at: "2026-09-12T10:00:00Z" } as unknown as FuelAuditMonthEvent;
    const s = monthSubline(view({ status: "reopened", left: 2, reopenEvent: ev }), "ru", TZ, TODAY);
    expect(s).toContain("осталось 2");
    expect(s).toContain("RE-9");
    expect(s).toContain("12.09");
  });
  it("проверено: кто, когда и что появилось после закрытия", () => {
    const s = monthSubline(view({ status: "closed", closedBy: "Иванов", closedAt: "2026-09-04T09:00:00Z", lateSoft: 2 }), "ru", TZ, TODAY);
    expect(s).toContain("Иванов, 04.09.2026");
    expect(s).toContain(tFormat("ru", "fuelSubLate", { n: "2" }));
  });
  it("в работе: остаток и живой срок возражения", () => {
    const s = monthSubline(view({ status: "in_work", left: 7, deadline: "2026-10-30" }), "ru", TZ, TODAY);
    expect(s).toBe(`осталось 7 · возражение в Hoyer до 30.10.2026`);
  });
  it("срок возражения прошёл: другая формулировка", () => {
    const s = monthSubline(view({ status: "in_work", left: 1, deadline: "2026-10-01" }), "ru", TZ, TODAY);
    expect(s).toContain("срок возражения истёк 01.10.2026");
  });
  it("ждёт счёт с остатком", () => {
    const s = monthSubline(view({ status: "waiting_invoice", left: 3 }), "ru", TZ, TODAY);
    expect(s).toBe("осталось 3 · нет счёта Hoyer");
  });
});
