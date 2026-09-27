// Карточка сотрудника показывает темы теми же словами, что группы и карта
// покрытия: другой бланк (DT3) и тема 8 в первый год (DT5).
import { describe, expect, it } from "vitest";
import { employeeRowView } from "./employee-row";

const row = (over: Partial<Parameters<typeof employeeRowView>[0]>) => ({
  state: "ok" as const, lastDate: null, dueOn: null, otherForm: false, firstDue: false, ...over,
});

describe("employeeRowView", () => {
  it("другой бланк — «Подписан другой бланк», красное, не засчитано (не «просрочен»)", () => {
    expect(employeeRowView(row({ state: "overdue", lastDate: "2026-06-01", otherForm: true }))).toEqual({
      counted: false, tone: "bad", labelKey: "briefingOtherForm", date: "2026-06-01",
    });
  });
  it("тема 8 в первый год: серое → жёлтое за 30 дней → красное", () => {
    expect(employeeRowView(row({ state: "ok", dueOn: "2027-06-01", firstDue: true }))).toMatchObject({ tone: "calm", labelKey: "briefingFirstDue", counted: false });
    expect(employeeRowView(row({ state: "due_soon", dueOn: "2027-06-01" }))).toMatchObject({ tone: "soon", labelKey: "briefingFirstDue" });
    expect(employeeRowView(row({ state: "never", dueOn: "2027-06-01" }))).toMatchObject({ tone: "bad", labelKey: "empBriefingNotDone" });
  });
  it("обычные подписи: действует и скоро — засчитаны, просрочено — нет", () => {
    expect(employeeRowView(row({ lastDate: "2026-09-01" }))).toMatchObject({ counted: true, tone: "ok" });
    expect(employeeRowView(row({ state: "due_soon", lastDate: "2025-10-01" }))).toMatchObject({ counted: true, tone: "soon" });
    expect(employeeRowView(row({ state: "overdue", lastDate: "2024-01-01" }))).toMatchObject({ counted: false, tone: "bad", labelKey: "empBriefingOverdue" });
  });
});

describe("карточка сотрудника берёт это правило, а не своё", () => {
  it("раздел инструктажей считает и красит через employeeRowView и называет темы как группы", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/components/personnel/employee-briefings-section.tsx", "utf8");
    expect(src).toContain("employeeRowView(");
    expect(src).toContain("BRIEFING_CATEGORY_KEY[row.category]");
    expect(src).not.toMatch(/state === "overdue" \|\| \(state === "due_soon"/);
  });
});
