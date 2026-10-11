import { describe, expect, it, vi } from "vitest";

// history.ts тянет серверный клиент Supabase (next/headers) — для чистой функции он не нужен.
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/authors", () => ({ authorNames: vi.fn() }));

import { assignmentEvents, repairHistoryEvents, type AssignmentRow } from "./history";
import { t } from "@/lib/i18n/messages";

const names = new Map([
  ["e1", "Ion Popescu"],
  ["e2", "Anna Kowalska"],
]);
const authorOf = (id: unknown) => (id === "u1" ? "Admin" : undefined);

describe("assignmentEvents", () => {
  it("открытая запись с неизвестным началом — одна строка, «начало не записано» вместо даты", () => {
    const rows: AssignmentRow[] = [
      { employee_id: "e1", assigned_at: "2026-09-16T10:00:00Z", released_at: null, assigned_by: null, start_known: false, end_known: true },
    ];
    const ev = assignmentEvents(rows, names, authorOf, "ru");
    expect(ev).toHaveLength(1);
    expect(ev[0].date).toBe(t("ru", "rptStartNotRecorded"));
    expect(ev[0].detail).toBe(`${t("ru", "rptStartNotRecorded")} → ${t("ru", "historyNow")}`);
    expect(ev[0].title).toBe(`${t("ru", "historyDriverChange")}: Ion Popescu`);
    expect(ev[0].sort).toBe("2026-09-16T10:00:00Z");
  });

  it("известное начало и закрытая запись — даты как раньше, автор подставлен", () => {
    const rows: AssignmentRow[] = [
      { employee_id: "e2", assigned_at: "2026-03-01T08:00:00Z", released_at: "2026-05-02T09:00:00Z", assigned_by: "u1", start_known: true, end_known: true },
    ];
    const [ev] = assignmentEvents(rows, names, authorOf, "de");
    expect(ev.date).toBe("2026-03-01");
    expect(ev.detail).toBe("2026-03-01 → 2026-05-02");
    expect(ev.author).toBe("Admin");
  });

  it("неизвестный сотрудник — прочерк, строк ровно по записям (без добавочной «сейчас»)", () => {
    const rows: AssignmentRow[] = [
      { employee_id: "x", assigned_at: "2026-01-01T00:00:00Z", released_at: null, assigned_by: null, start_known: true, end_known: true },
    ];
    const ev = assignmentEvents(rows, names, authorOf, "en");
    expect(ev).toHaveLength(1);
    expect(ev[0].title.endsWith(": —")).toBe(true);
    expect(ev[0].detail).toBe(`2026-01-01 → ${t("en", "historyNow")}`);
  });

  it("конец не записан (end_known = false) — подпись вместо даты закрытия", () => {
    const rows: AssignmentRow[] = [
      { employee_id: "e2", assigned_at: "2026-03-01T08:00:00Z", released_at: "2026-09-16T12:00:00Z", assigned_by: null, start_known: true, end_known: false },
    ];
    const [ev] = assignmentEvents(rows, names, authorOf, "de");
    expect(ev.detail).toBe(`2026-03-01 → ${t("de", "rptEndNotRecorded")}`);
    expect(t("de", "rptEndNotRecorded")).toBe("Ende nicht erfasst");
  });
});

describe("repairHistoryEvents (ремонты в ленте машины, Веркштат 11.10)", () => {
  const rows = [
    { id: "r1", occurredOn: "2026-10-01", description: "Bremsen vorne", status: "in_progress" as const, kind: "repair" as const },
    { id: "r2", occurredOn: "2026-09-12", description: "Ölwechsel", status: "done" as const, kind: "recorded" as const },
  ];

  it("строка: дата, суть, этап; без права на мастерскую ссылки нет", () => {
    const ev = repairHistoryEvents(rows, "ru", false);
    expect(ev).toHaveLength(2);
    expect(ev[0].date).toBe("2026-10-01");
    expect(ev[0].title).toContain("Bremsen vorne");
    expect(ev[0].detail).toBe(t("ru", "repairStageInProgress"));
    expect(ev.every((e) => e.href === undefined)).toBe(true);
  });

  it("с правом на мастерскую — ссылка на ремонт в Веркштате", () => {
    const ev = repairHistoryEvents(rows, "ru", true);
    expect(ev.map((e) => e.href)).toEqual(["/workshop/repairs/r1", "/workshop/repairs/r2"]);
  });

  it("акт ремонта — только у завершённого и только с правом на мастерскую", () => {
    expect(repairHistoryEvents(rows, "ru", true).map((e) => e.reportUrl)).toEqual([
      undefined,
      "/workshop/repairs/r2/report",
    ]);
    expect(repairHistoryEvents(rows, "ru", false).every((e) => e.reportUrl === undefined)).toBe(true);
  });

  it("записанная работа помечена, у обычного ремонта метки нет", () => {
    const [repair, recorded] = repairHistoryEvents(rows, "ru", false);
    expect(repair.detail).not.toContain(t("ru", "repairKindRecorded"));
    expect(recorded.detail).toContain(t("ru", "repairKindRecorded"));
    expect(recorded.detail).toContain(t("ru", "repairStageDone"));
  });

  it("чтение не удалось (null) — одна строка-пометка, а не пустая лента", () => {
    const ev = repairHistoryEvents(null, "ru", true);
    expect(ev).toHaveLength(1);
    expect(ev[0].title).toBe(t("ru", "repairHistoryLoadFailed"));
    expect(ev[0].href).toBeUndefined();
  });

  it("ремонтов нет — строк нет", () => {
    expect(repairHistoryEvents([], "ru", true)).toEqual([]);
  });
});
