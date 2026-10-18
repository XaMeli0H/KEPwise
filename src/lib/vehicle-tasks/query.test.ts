// Имена исполнителей задачи (271): оба по порядку, отключённый участник — тоже по
// имени (снимок задачи живёт дольше, чем человек в команде), «выполнил» — по done_by.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
const { assigneeNamesOf } = await import("./query");

const names = new Map([
  ["A", "Anna"],
  ["B", "Boris"],
]);

describe("assigneeNamesOf", () => {
  it("оба исполнителя — по порядку", () => {
    expect(assigneeNamesOf({ assigned_to: "A", co_assigned_to: "B" }, names)).toEqual(["Anna", "Boris"]);
  });
  it("один исполнитель", () => {
    expect(assigneeNamesOf({ assigned_to: "B", co_assigned_to: null }, names)).toEqual(["Boris"]);
  });
  it("без исполнителя — пусто", () => {
    expect(assigneeNamesOf({ assigned_to: null, co_assigned_to: null }, names)).toEqual([]);
  });
  it("участника больше нет в списке — без пустого имени", () => {
    expect(assigneeNamesOf({ assigned_to: "X", co_assigned_to: "A" }, names)).toEqual(["Anna"]);
  });
  it("тот же человек дважды — одно имя", () => {
    expect(assigneeNamesOf({ assigned_to: "A", co_assigned_to: "A" }, names)).toEqual(["Anna"]);
  });
});
