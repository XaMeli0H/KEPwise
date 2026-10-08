// Где была машина в момент нарушения — служебное чтение журнала передач. Граница:
// только цепочка ЭТОЙ машины активной организации; наружу — название и день, ни одного id.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const VEH = "aaaaaaaa-0000-4000-8000-0000000000a1";
const VEH_B = "bbbbbbbb-0000-4000-8000-0000000000b1";
const KEY = "dddddddd-0000-4000-8000-000000000001";

type Call = { table: string; op: string; args: unknown[] }[];
let calls: Call = [];
let touch: { object_key: string }[] = [];
let chain: Record<string, unknown>[] = [];
let failOn: "touch" | "chain" | null = null;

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
    expect(await vehicleOtherCompanyAt(ORG, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin")).toBeNull();
    expect(flat().filter((c) => c.op === "select")).toHaveLength(1);
  });

  it("первый запрос привязан к машине И к организации сессии", async () => {
    await vehicleOtherCompanyAt(ORG, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin");
    const ors = flat().filter((c) => c.op === "or").map((c) => String(c.args[0]));
    expect(ors).toContain(`source_id.eq.${VEH},target_id.eq.${VEH}`);
    expect(ors).toContain(`source_org.eq.${ORG},target_org.eq.${ORG}`);
    expect(flat().some((c) => c.op === "eq" && c.args[0] === "kind" && c.args[1] === "vehicle")).toBe(true);
  });

  it("цепочка читается только по ключу этой машины", async () => {
    await vehicleOtherCompanyAt(ORG, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin");
    expect(flat().some((c) => c.op === "in" && c.args[0] === "object_key" && JSON.stringify(c.args[1]) === JSON.stringify([KEY]))).toBe(true);
  });

  it("у отправителя после передачи: название и день, ничего лишнего", async () => {
    const r = await vehicleOtherCompanyAt(ORG, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin");
    expect(r).toEqual({ kind: "other_company", companyName: "Firma B", since: "2026-10-07", phase: "after" });
    expect(JSON.stringify(r)).not.toContain(VEH_B);
  });

  it("ошибка журнала — исключение (закрываемся), а не «машина была здесь»", async () => {
    failOn = "touch";
    await expect(vehicleOtherCompanyAt(ORG, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin")).rejects.toThrow();
    failOn = "chain";
    await expect(vehicleOtherCompanyAt(ORG, VEH, "2026-10-09T08:00:00Z", "Europe/Berlin")).rejects.toThrow();
  });

  it("не uuid в запросе — до базы не доходит", async () => {
    await expect(vehicleOtherCompanyAt(ORG, "x),id.neq.(y", "2026-10-09T08:00:00Z", "Europe/Berlin")).resolves.toBeNull();
    expect(calls).toHaveLength(0);
  });
});
