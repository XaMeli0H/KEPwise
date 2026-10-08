// suggestDriverAt: исход «в другой фирме» по журналу передач (Task 10). Остальная
// развилка покрыта suggest.test.ts (pickDriver), здесь — только сборка входов и порядок.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const VEH = "aaaaaaaa-0000-4000-8000-0000000000a1";
const EMP = "eeeeeeee-0000-4000-8000-000000000001";

let elsewhere: unknown = null;
let elsewhereError = false;
const locCalls: unknown[][] = [];
const loadPeriod = vi.fn(async () => ({ input: {} }));

vi.mock("@/lib/auth/session", () => ({
  hasOrgContext: () => true,
  hasModuleAccess: () => true,
  canEditModule: () => true,
  getSessionContext: async () => null,
}));
vi.mock("@/lib/linked/vehicle-location-server", () => ({
  vehicleOtherCompanyAt: async (...args: unknown[]) => {
    locCalls.push(args);
    if (elsewhereError) throw new Error("boom");
    return elsewhere;
  },
}));
vi.mock("@/lib/tourenplanung/load", () => ({ loadPeriod }));
vi.mock("@/lib/tourenplanung/board", () => ({ buildBoard: () => ({ tours: [] }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const row =
        table === "vehicles"
          ? { id: VEH, fleet_number: "1", assigned_employee_id: EMP }
          : null;
      const b: Record<string, unknown> = {};
      for (const op of ["select", "eq", "order", "limit", "range"]) b[op] = () => b;
      b.maybeSingle = async () => ({ data: row, error: null });
      b.then = (resolve: (r: unknown) => unknown) => resolve({ data: [], error: null });
      return b;
    },
  }),
}));

const { suggestDriverAt } = await import("./lookup-server");

const COMP = "aaaaaaaa-0000-4000-8000-0000000000c0";
const session = { organization: { id: ORG, timezone: "Europe/Berlin" }, company: { id: COMP } } as never;

beforeEach(() => {
  elsewhere = null;
  elsewhereError = false;
  locCalls.length = 0;
  loadPeriod.mockClear();
});

describe("suggestDriverAt: связанные фирмы", () => {
  it("до передачи у получателя — other_company с названием отправителя, план не строится", async () => {
    elsewhere = { kind: "other_company", companyName: "Firma A", since: "2026-10-07", phase: "before" };
    const r = await suggestDriverAt(session, VEH, "2026-10-01T08:00:00Z");
    expect(r).toEqual({ kind: "other_company", companyName: "Firma A", since: "2026-10-07", phase: "before" });
    expect(loadPeriod).not.toHaveBeenCalled();
  });

  it("в журнал уходит ФИРМА (не локация), МОМЕНТ и пояс, а не день", async () => {
    await suggestDriverAt(session, VEH, "2026-10-01T08:00:00Z");
    expect(locCalls[0]).toEqual([COMP, VEH, "2026-10-01T08:00:00Z", "Europe/Berlin"]);
  });

  it("после передачи (журнал молчит) — прежняя логика (журнала закреплений нет — нынешний водитель)", async () => {
    const r = await suggestDriverAt(session, VEH, "2026-10-09T08:00:00Z");
    expect(r).toMatchObject({ employeeId: EMP, source: "current" });
    expect("kind" in (r as object)).toBe(false);
    expect(loadPeriod).toHaveBeenCalledTimes(1);
  });

  it("журнал не прочитался — отказ lookupFailed, а не подсказка", async () => {
    elsewhereError = true;
    await expect(suggestDriverAt(session, VEH, "2026-10-09T08:00:00Z")).rejects.toMatchObject({ digest: "lookupFailed" });
  });
});
