// Задачи по машине в ассистенте (271, Р.8): список отдаёт исполнителей по имени,
// карточка предложения говорит, кому уйдёт задача — обоим ответственным за автопарк.
import { beforeEach, describe, expect, it, vi } from "vitest";

const VEHICLE = {
  id: "veh-1",
  fleet_number: "KEP-12",
  plate_number: "B-KE 1212",
  make: "Ford",
  model: "Transit",
  status: "active",
  current_odometer: 84210,
  assigned_employee_id: null,
};

function chain() {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "order", "neq", "is", "not", "gte", "range", "limit", "ilike", "or"]) c[m] = () => c;
  c.then = (resolve: (v: unknown) => unknown) => resolve({ data: [VEHICLE], error: null });
  return c;
}

vi.mock("@/lib/fuel-audit/fuel-org-server", () => ({ fuelHeadOf: async () => "head", fuelCompanyOrgIds: async () => ["head"] }));
vi.mock("@/lib/fuel-audit/month-server", () => ({ loadMonthViews: vi.fn(), auditStartMonth: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: () => chain() }) }));

let assignees: string[] = [];
vi.mock("@/lib/vehicle-tasks/assignees", () => ({ fleetTaskAssignees: async () => assignees }));
const getMembers = vi.fn(async () => [
  { id: "A", fullName: "Anna", isActive: true },
  { id: "B", fullName: "Boris", isActive: false },
]);
vi.mock("@/lib/members/query", () => ({ getMembers }));
// Имена исполнителей задач — узким чтением (отключённого RLS профилей не отдаёт, 197).
const taskPeopleNames = vi.fn(async () => ({
  byMember: new Map([
    ["A", "Anna"],
    ["B", "Boris"],
  ]),
  byUser: new Map<string, string>(),
}));
vi.mock("@/lib/vehicle-tasks/names", () => ({ taskPeopleNames }));
vi.mock("@/lib/vehicle-tasks/query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vehicle-tasks/query")>()),
  getOpenVehicleTasks: async () => [
    { id: "t1", vehicle_id: "veh-1", title: "Reifen", due_date: null, assigned_to: "A", co_assigned_to: "B", fleet_number: "KEP-12" },
    { id: "t2", vehicle_id: "veh-1", title: "Putzen", due_date: null, assigned_to: null, co_assigned_to: null, fleet_number: "KEP-12" },
  ],
}));

const { buildProposal, executeReadTool } = await import("./execute");

beforeEach(() => {
  assignees = [];
  getMembers.mockClear();
  taskPeopleNames.mockClear();
});

describe("list_vehicle_tasks", () => {
  it("отдаёт исполнителей по имени, отключённого — тоже", async () => {
    const r = await executeReadTool("list_vehicle_tasks", {}, "org-1");
    expect(r.ok).toBe(true);
    expect((r as { json: unknown }).json).toEqual([
      { fleet: "KEP-12", title: "Reifen", due: null, assignees: ["Anna", "Boris"] },
      { fleet: "KEP-12", title: "Putzen", due: null, assignees: [] },
    ]);
    expect(taskPeopleNames).toHaveBeenCalledWith("org-1", expect.arrayContaining([expect.objectContaining({ id: "t1" })]));
  });
});

describe("propose_create_vehicle_task", () => {
  const build = () => buildProposal("propose_create_vehicle_task", { vehicle: "KEP-12", title: "Reifen", taskType: "tires" }, "org-1", "ru");
  const toField = async () => {
    const r = await build();
    expect(r.ok).toBe(true);
    return (r as { proposal: { fields: { label: string; value: string }[] } }).proposal.fields.find(
      (f) => f.label === "Кому уйдёт",
    );
  };

  it("двое ответственных — карточка называет обоих", async () => {
    assignees = ["A", "B"];
    expect((await toField())?.value).toBe("Anna, Boris");
  });

  it("никого — карточка говорит, что без исполнителя", async () => {
    expect((await toField())?.value).toMatch(/^без исполнителя/);
  });
});
