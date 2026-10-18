// Гард ввода (263): причина ремонта — одна из четырёх, категория склада — из тех, что
// предлагает форма. Чужое значение отсекается ДО базы понятным кодом, а не ошибкой check.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

const HEAD = "11111111-1111-4111-8111-111111111111";
const VEHICLE = "33333333-3333-4333-8333-333333333333";
const REPAIR = "44444444-4444-4444-8444-444444444444";

const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
const inserts: Record<string, unknown>[] = [];

function fakeDb() {
  return {
    from() {
      const b: Record<string, unknown> = {
        select: () => b,
        insert: (row: Record<string, unknown>) => (inserts.push(row), b),
        update: () => b,
        eq: () => b,
        single: async () => ({ data: { id: "i1" }, error: null }),
        // Год выпуска машины (нижняя граница даты записанной работы): не прочитан — границы нет.
        maybeSingle: async () => ({ data: null, error: null }),
      };
      (b as { then: unknown }).then = (r: (v: unknown) => unknown) => r({ data: [{ id: "i1" }], error: null });
      return b;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "module_company_ids" || fn === "edit_company_ids") return { data: [HEAD], error: null };
      rpcs.push({ fn, args });
      return { data: REPAIR, error: null };
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, refresh: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {}, errorResult: () => "error" }));
vi.mock("@/lib/fuel-audit/findings-server", () => ({
  recomputeFindingsQuietly: async () => {},
  currentAndPreviousHalves: () => ["2026-H2"],
}));
const session = {
  userId: "u1",
  organization: { id: HEAD, parent_id: null, timezone: "Europe/Berlin", is_demo: false },
  company: { id: HEAD },
  membership: { is_owner: false, module_access: { maintenance: "edit" } },
  isPlatformAdmin: false,
  observerMode: false,
  supportMode: false,
  profile: { locale: "de" },
  billing: { accessLevel: "full" },
  scope: { all: false, eligible: true },
} as unknown as SessionContext;
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionContext: async () => session,
}));

const repairs = await import("./repairs");
const workshop = await import("./workshop");

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { digest?: string }).digest ?? (e as Error).message;
  }
  return "ok";
}

beforeEach(() => {
  rpcs.length = 0;
  inserts.length = 0;
});

const base = { vehicleId: VEHICLE, odometer: 1000, description: "x" };

describe("createRepair / updateRepair: причина", () => {
  it.each(["breakdown", "maintenance", "wear", "accident"])("%s проходит в repair_create", async (cause) => {
    expect(await codeOf(repairs.createRepair({ ...base, cause } as never))).toBe("ok");
    expect(rpcs.find((r) => r.fn === "repair_create")?.args.p_cause).toBe(cause);
  });

  it.each(["", "scheduled", undefined, "BREAKDOWN"])("%j — errValueUnsupported, база не тронута", async (cause) => {
    expect(await codeOf(repairs.createRepair({ ...base, cause } as never))).toBe("errValueUnsupported");
    expect(rpcs.filter((r) => r.fn === "repair_create")).toEqual([]);
  });

  it("правка нового ремонта: новая причина проходит, чужая — отказ", async () => {
    expect(await codeOf(repairs.updateRepair({ id: REPAIR, cause: "maintenance" }))).toBe("ok");
    expect(rpcs.find((r) => r.fn === "repair_update")?.args.p_payload).toMatchObject({ cause: "maintenance" });
    rpcs.length = 0;
    expect(await codeOf(repairs.updateRepair({ id: REPAIR, cause: "scheduled" as never }))).toBe("errValueUnsupported");
    expect(rpcs.filter((r) => r.fn === "repair_update")).toEqual([]);
  });
});

describe("recordDoneWork: причина уже сделанной работы (264)", () => {
  const done = { vehicleId: VEHICLE, occurredOn: "2026-09-30", odometer: 900, description: "Ölwechsel", parts: [] };

  it.each(["breakdown", "maintenance", "wear", "accident"])("%s доходит до payload repair_record_done", async (cause) => {
    expect(await codeOf(repairs.recordDoneWork({ ...done, cause } as never))).toBe("ok");
    expect(rpcs.find((r) => r.fn === "repair_record_done")?.args.p_payload).toMatchObject({ cause });
  });

  it.each(["", "scheduled", undefined, null, "Maintenance"])("%j — errValueUnsupported, база не тронута", async (cause) => {
    expect(await codeOf(repairs.recordDoneWork({ ...done, cause } as never))).toBe("errValueUnsupported");
    expect(rpcs.filter((r) => r.fn === "repair_record_done")).toEqual([]);
  });
});

describe("addStockItem / updateStockItem: категория", () => {
  const item = { name: "Lampe", unit: "pcs" as const, minQuantity: 0, compatibleModels: [] };

  it("новая категория (electrical) пишется", async () => {
    expect(await workshop.addStockItem({ ...item, category: "electrical" })).toMatchObject({ ok: true });
    expect(inserts[0]).toMatchObject({ category: "electrical" });
  });

  it.each(["consumables", "junk"])("%s — errValueUnsupported, без записи", async (category) => {
    expect(await workshop.addStockItem({ ...item, category } as never)).toEqual({ ok: false, error: "errValueUnsupported" });
    expect(await workshop.updateStockItem("55555555-5555-4555-8555-555555555555", { ...item, category } as never)).toEqual({
      ok: false,
      error: "errValueUnsupported",
    });
    expect(inserts).toEqual([]);
  });
});
