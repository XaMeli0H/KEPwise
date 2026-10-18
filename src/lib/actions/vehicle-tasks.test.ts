// Задача по машине обоим ответственным за автопарк (271, цель 5, Р.6–Р.7). Заглушка
// держит в памяти ответственных, участников и задачи; update фильтрует по всем
// `.eq()` — так видно, что «выполнено» второй раз ничего не перезаписывает.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Resp = { organization_id: string; category: string; slot: 1 | 2; member_id: string };
type Member = {
  id: string;
  organization_id: string;
  is_owner: boolean;
  is_active: boolean;
  module_access: Record<string, string> | null;
};
type Task = Record<string, unknown> & { id: string; status: string };

let resp: Resp[] = [];
let members: Member[] = [];
let tasks: Task[] = [];
let nextId = 1;

function fakeDb() {
  return {
    from(table: string) {
      const filters: [string, unknown][] = [];
      const inFilters: [string, unknown[]][] = [];
      let op: "select" | "insert" | "update" = "select";
      let payload: Record<string, unknown> = {};
      let single = false;
      const match = (r: Record<string, unknown>) =>
        filters.every(([k, v]) => r[k] === v) && inFilters.every(([k, vs]) => vs.includes(r[k]));
      const source = (): Record<string, unknown>[] =>
        table === "org_responsibilities" ? resp : table === "organization_members" ? members : tasks;
      const run = () => {
        if (op === "insert") {
          tasks.push({ id: `t${nextId++}`, status: "open", ...payload } as Task);
          return { data: null, error: null };
        }
        if (op === "update") {
          const hit = tasks.filter(match);
          for (const r of hit) Object.assign(r, payload);
          return { data: hit.map((r) => ({ id: r.id })), error: null };
        }
        const data = source().filter(match).map((r) => ({ ...r }));
        return { data: single ? (data[0] ?? null) : data, error: null };
      };
      const builder = {
        select: () => builder,
        eq: (k: string, v: unknown) => {
          filters.push([k, v]);
          return builder;
        },
        in: (k: string, vs: unknown[]) => {
          inFilters.push([k, vs]);
          return builder;
        },
        maybeSingle: () => {
          single = true;
          return builder;
        },
        insert: (p: Record<string, unknown>) => {
          op = "insert";
          payload = p;
          return builder;
        },
        update: (p: Record<string, unknown>) => {
          op = "update";
          payload = p;
          return builder;
        },
        then: (resolve: (r: unknown) => unknown) => resolve(run()),
      };
      return builder;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("./ownership", () => ({ assertOwned: async () => {} }));
let userId = "u1";
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({ userId, organization: { id: "org-1" } }),
  hasOrgContext: () => true,
  canEditModule: () => true,
  refuseEdit: () => new Error("refused"),
}));

const { createVehicleTask, completeVehicleTask, reopenVehicleTask } = await import("./vehicle-tasks");

const member = (id: string, over: Partial<Member> = {}): Member => ({
  id,
  organization_id: "org-1",
  is_owner: false,
  is_active: true,
  module_access: { fleet: "edit" },
  ...over,
});
const fleetResp = (member_id: string, slot: 1 | 2): Resp => ({
  organization_id: "org-1",
  category: "fleet",
  slot,
  member_id,
});
const create = (assignedTo?: string | null) =>
  createVehicleTask({ vehicleId: "v1", title: "Reifen", taskType: "tires", ...(assignedTo !== undefined ? { assignedTo } : {}) });
const assignees = () => tasks.map((t) => [t.assigned_to, t.co_assigned_to]);
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { digest?: string }).digest;
  }
  return "no error";
};

beforeEach(() => {
  resp = [];
  members = [member("owner", { is_owner: true, module_access: null }), member("A"), member("B")];
  tasks = [];
  nextId = 1;
  userId = "u1";
});

describe("createVehicleTask — снимок исполнителей", () => {
  it("двое ответственных за автопарк с правом — A и B", async () => {
    resp = [fleetResp("A", 1), fleetResp("B", 2)];
    await create();
    expect(assignees()).toEqual([["A", "B"]]);
  });

  it("порядок — по слоту, а не по порядку строк", async () => {
    resp = [fleetResp("B", 2), fleetResp("A", 1)];
    await create();
    expect(assignees()).toEqual([["A", "B"]]);
  });

  it("B без права на автопарк — только A", async () => {
    members = members.map((m) => (m.id === "B" ? { ...m, module_access: { hr: "edit" } } : m));
    resp = [fleetResp("A", 1), fleetResp("B", 2)];
    await create();
    expect(assignees()).toEqual([["A", null]]);
  });

  it("B отключён — только A", async () => {
    members = members.map((m) => (m.id === "B" ? { ...m, is_active: false } : m));
    resp = [fleetResp("A", 1), fleetResp("B", 2)];
    await create();
    expect(assignees()).toEqual([["A", null]]);
  });

  it("A отключён — B становится исполнителем", async () => {
    members = members.map((m) => (m.id === "A" ? { ...m, is_active: false } : m));
    resp = [fleetResp("A", 1), fleetResp("B", 2)];
    await create();
    expect(assignees()).toEqual([["B", null]]);
  });

  it("ни одного ответственного — без исполнителя, владельцу не уходит (П.3)", async () => {
    await create();
    expect(assignees()).toEqual([[null, null]]);
  });

  it("ответственные есть, но оба без права — без исполнителя, не владельцу", async () => {
    members = members.map((m) => (m.id === "owner" ? m : { ...m, module_access: null }));
    resp = [fleetResp("A", 1), fleetResp("B", 2)];
    await create();
    expect(assignees()).toEqual([[null, null]]);
  });

  it("исполнитель выбран — только он, второго нет", async () => {
    resp = [fleetResp("A", 1), fleetResp("B", 2)];
    await create("B");
    expect(assignees()).toEqual([["B", null]]);
  });

  it("ответственные другой организации не попадают", async () => {
    resp = [{ ...fleetResp("A", 1), organization_id: "org-2" }];
    await create();
    expect(assignees()).toEqual([[null, null]]);
  });
});

describe("completeVehicleTask / reopenVehicleTask", () => {
  beforeEach(() => {
    tasks = [{ id: "t1", organization_id: "org-1", vehicle_id: "v1", status: "open", done_by: null, done_at: null }];
  });

  it("закрывает открытую и пишет, кто закрыл", async () => {
    await completeVehicleTask("t1", "v1");
    expect(tasks[0]).toMatchObject({ status: "done", done_by: "u1" });
  });

  it("второй раз — taskAlreadyDone, «выполнил» не перезаписан", async () => {
    await completeVehicleTask("t1", "v1");
    const doneAt = tasks[0].done_at;
    userId = "u2";
    expect(await code(completeVehicleTask("t1", "v1"))).toBe("taskAlreadyDone");
    expect(tasks[0]).toMatchObject({ status: "done", done_by: "u1", done_at: doneAt });
  });

  it("задачи нет или её не видно — не «уже выполнена»", async () => {
    expect(await code(completeVehicleTask("missing", "v1"))).toBe("errNoRightsHere");
  });

  it("открыть снова — только выполненную", async () => {
    expect(await code(reopenVehicleTask("t1", "v1"))).toBe("taskAlreadyOpen");
    expect(tasks[0]).toMatchObject({ status: "open" });
    await completeVehicleTask("t1", "v1");
    await reopenVehicleTask("t1", "v1");
    expect(tasks[0]).toMatchObject({ status: "open", done_by: null, done_at: null });
  });
});
