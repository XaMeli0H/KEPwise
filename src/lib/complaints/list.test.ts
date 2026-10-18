import { describe, it, expect } from "vitest";
import { complaintView, driverNeedsCheck, parseComplaintView, sortForView } from "./list";
import type { ComplaintStatus } from "@/types/database";

const row = (id: string, p: Partial<{ status: ComplaintStatus; due_at: string | null; due_legacy: boolean; kind: string; occurred_on: string; closed_at: string | null; updated_at: string }> = {}) => ({
  id,
  status: "open" as ComplaintStatus,
  due_at: null,
  due_legacy: false,
  kind: "damage",
  occurred_on: "2026-10-01",
  closed_at: null,
  updated_at: "2026-10-01T10:00:00Z",
  ...p,
});

describe("complaints list", () => {
  it("parseComplaintView: неизвестное — активные", () => {
    expect(parseComplaintView(undefined)).toBe("active");
    expect(parseComplaintView("x")).toBe("active");
    expect(parseComplaintView("waiting")).toBe("waiting");
    expect(parseComplaintView("closed")).toBe("closed");
  });

  it("complaintView по статусу", () => {
    expect(complaintView("open")).toBe("active");
    expect(complaintView("waiting_client")).toBe("waiting");
    for (const s of ["resolved", "lost", "no_consequence", "archived"] as const) expect(complaintView(s)).toBe("closed");
  });

  it("активные: по сроку, бессрочные (Information, старые) в конце", () => {
    const rows = [
      row("info", { kind: "information", occurred_on: "2026-10-10" }),
      row("late", { due_at: "2026-10-20T21:59:59Z" }),
      row("legacy", { due_legacy: true, occurred_on: "2026-08-01", due_at: null }),
      row("overdue", { due_at: "2026-10-05T21:59:59Z" }),
      row("soon", { due_at: "2026-10-14T21:59:59Z" }),
    ];
    expect(sortForView(rows, "active").map((r) => r.id)).toEqual(["overdue", "soon", "late", "info", "legacy"]);
  });

  it("закрытые: свежезакрытые сверху", () => {
    const rows = [
      row("a", { status: "resolved", closed_at: "2026-10-01T10:00:00Z" }),
      row("b", { status: "lost", closed_at: "2026-10-09T10:00:00Z" }),
    ];
    expect(sortForView(rows, "closed").map((r) => r.id)).toEqual(["b", "a"]);
  });

  it("driverNeedsCheck: текущее закрепление и дата поступления — проверить; вручную — нет", () => {
    expect(driverNeedsCheck({ driver_id: "d", driver_source: "regular_current", driver_by_received_date: false })).toBe(true);
    expect(driverNeedsCheck({ driver_id: "d", driver_source: "plan", driver_by_received_date: true })).toBe(true);
    expect(driverNeedsCheck({ driver_id: "d", driver_source: "plan", driver_by_received_date: false })).toBe(false);
    expect(driverNeedsCheck({ driver_id: "d", driver_source: "manual", driver_by_received_date: true })).toBe(false);
    expect(driverNeedsCheck({ driver_id: null, driver_source: null, driver_by_received_date: true })).toBe(false);
  });
});
