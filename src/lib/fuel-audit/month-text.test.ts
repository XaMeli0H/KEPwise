import { describe, expect, it } from "vitest";
import { reopenReasonText, sortMonths, statusLabelKey, monthTitle } from "./month-text";
import { t } from "@/lib/i18n/messages";
import type { MonthStatusKind } from "./month";
import type { FuelAuditMonthEvent } from "@/types/database";

const v = (month: string, status: MonthStatusKind) => ({ month, status });
const ev = (over: Partial<FuelAuditMonthEvent>): FuelAuditMonthEvent => ({
  id: "e", organization_id: "o", month: "2026-07-01", kind: "reopened", half: null, vehicle_id: null,
  reason_code: "manual", reason: "", details: {}, actor_id: null, created_at: "2026-09-12T10:00:00Z", ...over,
});

describe("sortMonths", () => {
  it("действия выше идущего месяца, проверенные ниже, внутри групп новые выше", () => {
    const out = sortMonths([
      v("2026-08", "closed"), v("2026-10", "running"), v("2026-05", "in_work"),
      v("2026-07", "reopened"), v("2026-06", "closed"), v("2026-09", "ready"), v("2026-04", "waiting_invoice"),
    ]);
    expect(out.map((x) => x.month)).toEqual([
      "2026-09", "2026-07", "2026-05", "2026-04", "2026-10", "2026-08", "2026-06",
    ]);
  });
});

describe("reopenReasonText", () => {
  it("новый счёт называет номер документа", () => {
    expect(reopenReasonText("ru", ev({ reason_code: "new_invoice", details: { doc_no: "RE-123" } }))).toContain("RE-123");
  });
  it("ручная причина — текст человека", () => {
    expect(reopenReasonText("ru", ev({ reason_code: "manual", reason: "ошиблись в сумме" }))).toBe("ошиблись в сумме");
  });
  it("без события — общий текст", () => {
    expect(reopenReasonText("ru", null)).toBe(t("ru", "fuelReopenGeneric"));
  });
  it("число жёстких находок попадает в текст", () => {
    expect(reopenReasonText("de", ev({ reason_code: "new_hard_findings", details: { count: 3 } }))).toContain("3");
  });
});

describe("слова", () => {
  it("у каждого статуса есть ключ, и он переведён", () => {
    for (const k of ["before_start", "running", "reopened", "closed", "empty", "waiting_invoice", "in_work", "ready"] as const) {
      expect(t("ru", statusLabelKey(k))).not.toBe(statusLabelKey(k));
    }
  });
  it("название месяца с годом", () => {
    expect(monthTitle("ru", "2026-09").toLowerCase()).toContain("сентябрь");
  });
});
