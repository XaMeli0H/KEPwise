// list_reminders: доступ и адресность (ночной прогон 27.09, M7).
//
// До 27.09 инструмент висел на праве «автопарк»: кадровик не мог спросить
// ассистента о своих напоминаниях, а человек с автопарком получал ленту ВСЕЙ
// фирмы, а не свою из колокольчика. Правило теперь то же, что у страницы
// /reminders: открыто любому участнику, лента — routedReminders зрителя.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Reminder } from "@/lib/reminders/query";

const routed = vi.fn();
vi.mock("@/lib/reminders/personal", () => ({
  routedReminders: (...a: unknown[]) => routed(...a),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));

import { LIST_REMINDERS_TOOL, TOOLS, toolsForUser } from "./tools";
import { executeReadTool } from "./execute";

const names = (tools: { name: string }[]) => tools.map((t) => t.name);

describe("list_reminders — кому доступен", () => {
  it("кадровику без автопарка", () => {
    expect(names(toolsForUser({ hr: "view" }, false))).toContain("list_reminders");
  });

  it("человеку без единого модуля — как страница /reminders", () => {
    expect(names(toolsForUser({}, false))).toContain("list_reminders");
  });

  it("не привязан к модулю и не задваивается у админа", () => {
    expect(TOOLS.some((t) => t.name === "list_reminders")).toBe(false);
    const all = names(toolsForUser({}, true));
    expect(all.filter((n) => n === "list_reminders")).toHaveLength(1);
    expect(all.filter((n) => n === "run_query")).toHaveLength(1);
    expect(LIST_REMINDERS_TOOL.mode).toBe("read");
  });
});

describe("list_reminders — чья лента", () => {
  const viewer = {
    organization: { id: "org", timezone: "Europe/Berlin", parent_id: null },
    membership: { id: "m-hr", is_owner: false, module_access: { hr: "view" } },
    isPlatformAdmin: false,
    userId: "u-hr",
  };
  const row: Reminder = {
    key: "birthday-e1",
    category: "birthday",
    title: "Anna",
    detail: "",
    href: "/employees/e1",
    severity: "yellow",
    actionRequired: false,
  };

  beforeEach(() => routed.mockReset());

  it("отдаёт ленту зрителя из routedReminders, а не всю фирму", async () => {
    routed.mockResolvedValue({ reminders: [row], has2fa: true, responsiblesCount: 1 });
    const r = await executeReadTool("list_reminders", {}, "org", {
      access: { hr: "view" },
      adminBypass: false,
      userId: "u-hr",
      locale: "ru",
      viewer,
    });
    expect(routed).toHaveBeenCalledWith(viewer);
    expect(r.ok).toBe(true);
    expect((r as { json: { category: string; title: string }[] }).json).toEqual([
      expect.objectContaining({ category: "birthday", title: "Anna", severity: "yellow" }),
    ]);
  });

  it("без сессии зрителя ленту не отдаёт", async () => {
    const r = await executeReadTool("list_reminders", {}, "org", {
      access: {},
      adminBypass: true,
      userId: "u",
    });
    expect(r.ok).toBe(false);
    expect(routed).not.toHaveBeenCalled();
  });
});
