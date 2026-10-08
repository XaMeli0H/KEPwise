// Где была машина в момент нарушения — служебное чтение журнала передач. Граница:
// только цепочка ЭТОЙ машины активной организации; наружу — название и день, ни одного id.
import { beforeEach, describe, expect, it, vi } from "vitest";

const COMP = "aaaaaaaa-0000-4000-8000-000000000001"; // головная фирма сессии
const LOC2 = "aaaaaaaa-0000-4000-8000-000000000002"; // её вторая локация
const VEH = "aaaaaaaa-0000-4000-8000-0000000000a1";
const VEH_B = "bbbbbbbb-0000-4000-8000-0000000000b1";
const KEY = "dddddddd-0000-4000-8000-000000000001";

type Call = { table: string; op: string; args: unknown[] }[];
let calls: Call = [];
let touch: { object_key: string }[] = [];
let companyOrgs = [COMP, LOC2];
let chain: Record<string, unknown>[] = [];
let failOn: "touch" | "chain" | null = null;

vi.mock("./company-orgs-server", () => ({ companyOrgIdsServer: async () => companyOrgs }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const isChain = chainPhase;
      const b: Record<string, unknown> = {};
      for (const op of ["select", "eq", "or", "in", "order", "limit"]) {
        b[op] = (...args: unknown[]) => {
          calls.push([{ table, op, args }] as never);
          return b;
        };
      }
      b.then = (resolve: (r: unknown) => unknown) => {
        const which = isChain ? "chain" : "touch";
        if (failOn === which) return resolve({ data: null, error: { message: "boom" } });
        return resolve({ data: which === "chain" ? chain : touch, error: null });
      };
      chainPhase = true;
      return b;
    },
  }),
}));

let chainPhase = false;

const { vehicleOtherCompanyAt } = await import("./vehicle-location-server");

beforeEach(() => {
  calls = [];
  chainPhase = false;
  failOn = null;
  companyOrgs = [COMP, LOC2];
  touch = [{ object_key: KEY }];
  chain = [
    {
      id: "1",
      source_id: VEH,
      target_id: VEH_B,
      source_name: "Firma A",
      target_name: "Firma B",
      transferred_at: "2026-10-07T10:00:00Z",
    },
  ];
});

const flat = () => (calls as unknown as { table: string; op: string; args: unknown[] }[][]).map((c) => c[0]);

describe("vehicleOtherCompanyAt", () => {
  it("машина не уезжала — null, второй запрос не делается", async () => {
    touch = [];
    expect(await vehicleOtherCompanyAt(COMP, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin")).toBeNull();
    expect(flat().filter((c) => c.op === "select")).toHaveLength(1);
  });

  it("первый запрос привязан к машине И к организации сессии", async () => {
    await vehicleOtherCompanyAt(COMP, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin");
    const ors = flat().filter((c) => c.op === "or").map((c) => String(c.args[0]));
    expect(ors).toContain(`source_id.eq.${VEH},target_id.eq.${VEH}`);
    expect(ors).toContain(`source_org.in.(${COMP},${LOC2}),target_org.in.(${COMP},${LOC2})`);
    expect(flat().some((c) => c.op === "eq" && c.args[0] === "kind" && c.args[1] === "vehicle")).toBe(true);
  });

  it("передача села в локацию B1, машина потом переехала в B2: нарушение до передачи — other_company с названием А", async () => {
    const B1 = "bbbbbbbb-0000-4000-8000-000000000011";
    const B2 = "bbbbbbbb-0000-4000-8000-000000000012";
    const HEAD_B = "bbbbbbbb-0000-4000-8000-000000000010";
    companyOrgs = [HEAD_B, B1, B2];
    // Журнал хранит локацию на момент передачи (B1) и не обновляется при переезде в B2.
    const r = await vehicleOtherCompanyAt(HEAD_B, VEH_B, "2026-10-01T08:00:00Z", "Europe/Berlin");
    const ors = flat().filter((c) => c.op === "or").map((c) => String(c.args[0]));
    expect(ors.some((o) => o.includes(B1) && o.includes(B2) && o.includes(HEAD_B))).toBe(true);
    expect(r).toEqual({ kind: "other_company", companyName: "Firma A", since: "2026-10-07", phase: "before" });
  });

  it("цепочка читается только по ключу этой машины", async () => {
    await vehicleOtherCompanyAt(COMP, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin");
    expect(flat().some((c) => c.op === "in" && c.args[0] === "object_key" && JSON.stringify(c.args[1]) === JSON.stringify([KEY]))).toBe(true);
  });

  it("у отправителя после передачи: название и день, ничего лишнего", async () => {
    const r = await vehicleOtherCompanyAt(COMP, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin");
    expect(r).toEqual({ kind: "other_company", companyName: "Firma B", since: "2026-10-07", phase: "after" });
    expect(JSON.stringify(r)).not.toContain(VEH_B);
  });

  it("ошибка журнала — исключение (закрываемся), а не «машина была здесь»", async () => {
    failOn = "touch";
    await expect(vehicleOtherCompanyAt(COMP, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin")).rejects.toThrow();
    failOn = "chain";
    await expect(vehicleOtherCompanyAt(COMP, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin")).rejects.toThrow();
  });

  it("не uuid в запросе — до базы не доходит", async () => {
    await expect(vehicleOtherCompanyAt(COMP, "x),id.neq.(y", "2026-10-09T08:00:00Z", "Europe/Berlin")).resolves.toBeNull();
    expect(calls).toHaveLength(0);
  });
});
