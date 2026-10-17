import { beforeEach, describe, expect, it, vi } from "vitest";

// Фото в чате (17.10): служебный ключ отдаёт фото только активных участников
// компании и только из её локаций — проверяем фильтры запроса и отбор строк.
type Row = Record<string, unknown>;
const state: {
  employees: Row[];
  members: Row[];
  filters: { table: string; op: string; col: string; val: unknown }[];
} = { employees: [], members: [], filters: [] };

function builder(table: string) {
  const b: Record<string, unknown> = {};
  const note = (op: string) => (col: string, val?: unknown) => {
    state.filters.push({ table, op, col, val });
    return b;
  };
  Object.assign(b, {
    select: () => b,
    in: note("in"),
    is: note("is"),
    not: note("not"),
    eq: note("eq"),
    order: () => b,
    then: (res: (v: unknown) => unknown) =>
      Promise.resolve({ data: table === "employees" ? state.employees : state.members, error: null }).then(res),
  });
  return b;
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => builder(t) }) }));
vi.mock("@/lib/personnel/sick-notes-server", () => ({ companyOrgIdsOf: async () => ["head", "depot"] }));

const { chatAvatarRows } = await import("./avatars-server");

beforeEach(() => {
  state.employees = [];
  state.members = [];
  state.filters = [];
});

describe("chatAvatarRows", () => {
  it("фото только у активных участников компании: бывший участник — без фото", async () => {
    state.employees = [
      { id: "e1", user_id: "u1", photo_path: "head/employees/e1/photo-1.webp" },
      { id: "e2", user_id: "u2", photo_path: "depot/employees/e2/photo-2.webp" },
    ];
    state.members = [{ user_id: "u1" }];
    const out = await chatAvatarRows({ id: "head" }, ["u1", "u2"]);
    expect([...out.keys()]).toEqual(["u1"]);
    expect(out.get("u1")).toEqual({ employeeId: "e1", photoPath: "head/employees/e1/photo-1.webp" });
  });

  it("ищет только в локациях своей компании, без архива и без пустого фото", async () => {
    await chatAvatarRows({ id: "head" }, ["u1"]);
    const emp = state.filters.filter((f) => f.table === "employees");
    expect(emp).toContainEqual({ table: "employees", op: "in", col: "organization_id", val: ["head", "depot"] });
    expect(emp).toContainEqual({ table: "employees", op: "is", col: "archived_at", val: null });
    expect(emp.some((f) => f.op === "not" && f.col === "photo_path")).toBe(true);
    const mem = state.filters.filter((f) => f.table === "organization_members");
    expect(mem).toContainEqual({ table: "organization_members", op: "eq", col: "is_active", val: true });
    expect(mem).toContainEqual({ table: "organization_members", op: "in", col: "organization_id", val: ["head", "depot"] });
  });

  it("две карточки у одного аккаунта — берётся одна; пустой список — без запросов", async () => {
    state.employees = [
      { id: "e1", user_id: "u1", photo_path: "head/employees/e1/a.webp" },
      { id: "e9", user_id: "u1", photo_path: "depot/employees/e9/b.webp" },
    ];
    state.members = [{ user_id: "u1" }];
    expect((await chatAvatarRows({ id: "head" }, ["u1"])).size).toBe(1);
    state.filters = [];
    expect((await chatAvatarRows({ id: "head" }, [])).size).toBe(0);
    expect(state.filters).toEqual([]);
  });
});
