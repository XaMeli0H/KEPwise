// Имена людей задачи (271, Р.8): отключённый исполнитель и «выполнил» не пропадают
// (RLS профилей их не отдаёт, 197), но читаются узко — только участники этой
// организации и только id задачи.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Member = { id: string; user_id: string; organization_id: string };
const MEMBERS: Member[] = [
  { id: "mA", user_id: "uA", organization_id: "org-1" },
  { id: "mB", user_id: "uB", organization_id: "org-1" }, // отключён — для сервисного клиента не важно
  { id: "mX", user_id: "uX", organization_id: "org-2" },
];
const PROFILES = [
  { id: "uA", full_name: "Anna" },
  { id: "uB", full_name: "Boris" },
  { id: "uX", full_name: "Xenia" },
];
const calls: { table: string; select: string; filters: [string, string, unknown][] }[] = [];

function from(table: string) {
  const call = { table, select: "", filters: [] as [string, string, unknown][] };
  calls.push(call);
  const b = {
    select: (s: string) => ((call.select = s), b),
    eq: (k: string, v: unknown) => (call.filters.push(["eq", k, v]), b),
    in: (k: string, v: unknown) => (call.filters.push(["in", k, v]), b),
    then: (resolve: (r: unknown) => unknown) => {
      const src = (table === "profiles" ? PROFILES : MEMBERS) as Record<string, unknown>[];
      const data = src.filter((r) =>
        call.filters.every(([op, k, v]) => (op === "eq" ? r[k] === v : (v as unknown[]).includes(r[k]))),
      );
      return resolve({ data, error: null });
    },
  };
  return b;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from }) }));
const { taskPeopleNames } = await import("./names");

beforeEach(() => {
  calls.length = 0;
});

describe("taskPeopleNames", () => {
  it("исполнители (и отключённый) и «выполнил» — по имени", async () => {
    const r = await taskPeopleNames("org-1", [{ assigned_to: "mA", co_assigned_to: "mB", done_by: "uB" }]);
    expect([...r.byMember]).toEqual([
      ["mA", "Anna"],
      ["mB", "Boris"],
    ]);
    expect([...r.byUser]).toEqual([["uB", "Boris"]]);
  });

  it("участник чужой организации имени не получает", async () => {
    const r = await taskPeopleNames("org-1", [{ assigned_to: "mX", co_assigned_to: null, done_by: "uX" }]);
    expect(r.byMember.size).toBe(0);
    expect(r.byUser.size).toBe(0);
  });

  it("читает только id задач, участников — по организации, профили — id и full_name", async () => {
    await taskPeopleNames("org-1", [{ assigned_to: "mA", co_assigned_to: null, done_by: null }]);
    const members = calls.filter((c) => c.table === "organization_members");
    expect(members).toHaveLength(1);
    expect(members[0].filters).toEqual([
      ["eq", "organization_id", "org-1"],
      ["in", "id", ["mA"]],
    ]);
    const profiles = calls.find((c) => c.table === "profiles");
    expect(profiles?.select).toBe("id, full_name");
    expect(profiles?.filters).toEqual([["in", "id", ["uA"]]]);
  });

  it("задач без людей — ни одного запроса", async () => {
    const r = await taskPeopleNames("org-1", [{ assigned_to: null, co_assigned_to: null, done_by: null }]);
    expect(r.byMember.size + r.byUser.size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});
