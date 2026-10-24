import { describe, expect, it } from "vitest";
import { laterCheck, pickIssueAct } from "./last-handover";

const act = (id: string, submitted_at: string, to: string | null) => ({
  id,
  submitted_at,
  to_employee_id: to,
  status: "submitted" as const,
});

describe("pickIssueAct", () => {
  it("берёт последний акт, которым машину выдали именно этому водителю", () => {
    const rows = [
      act("a", "2026-01-01T10:00:00Z", "emp-1"),
      act("b", "2026-05-01T10:00:00Z", "emp-1"),
    ];
    expect(pickIssueAct(rows, "emp-1")?.id).toBe("b");
  });

  it("не берёт акт возврата — там водитель сдавал, а не получал", () => {
    expect(pickIssueAct([act("a", "2026-05-01T10:00:00Z", null)], "emp-1")).toBeNull();
  });

  it("не берёт акт другого водителя", () => {
    expect(pickIssueAct([act("a", "2026-05-01T10:00:00Z", "emp-2")], "emp-1")).toBeNull();
  });

  it("черновик не считается: под ним никто не расписался", () => {
    const draft = { ...act("a", "2026-05-01T10:00:00Z", "emp-1"), status: "draft" };
    expect(pickIssueAct([draft], "emp-1")).toBeNull();
  });

  it("нет актов — нечего показывать", () => {
    expect(pickIssueAct([], "emp-1")).toBeNull();
  });
});

describe("laterCheck — когда машину в последний раз проверяли", () => {
  it("акт позже осмотра — акт; осмотр позже — осмотр; при равенстве — акт", () => {
    expect(laterCheck("2026-10-20", "2026-09-01")).toEqual({ on: "2026-10-20", kind: "handover" });
    expect(laterCheck("2026-09-01", "2026-10-20")).toEqual({ on: "2026-10-20", kind: "inspection" });
    expect(laterCheck("2026-10-20", "2026-10-20")).toEqual({ on: "2026-10-20", kind: "handover" });
  });
  it("новая машина без акта — хотя бы дата осмотра; нет ничего — null", () => {
    expect(laterCheck(null, "2026-10-05")).toEqual({ on: "2026-10-05", kind: "inspection" });
    expect(laterCheck(undefined, undefined)).toBeNull();
  });
});
