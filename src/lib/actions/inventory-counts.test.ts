// «Поставить печать» (sealCountAgain): печать пишется служебным ключом, функции базы за
// ней нет — роль руководителя проверяет само действие (ревью Task 7).
import { beforeEach, describe, expect, it, vi } from "vitest";

const HEAD = "11111111-1111-4111-8111-111111111111";
const COUNT = "55555555-5555-4555-8555-555555555555";

const state: {
  count: Record<string, unknown> | null;
  item: Record<string, unknown> | null;
  leader: { data: unknown; error: { message: string } | null };
  rpcs: string[];
  sealed: string[];
  /** Фильтры `.eq` по таблицам: привязку к организации проверяем по ним. */
  eqs: { table: string; col: string; val: unknown }[];
} = { count: null, item: null, leader: { data: true, error: null }, rpcs: [], sealed: [], eqs: [] };

function fakeDb() {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "in"]) b[m] = () => b;
      b.eq = (col: string, val: unknown) => {
        state.eqs.push({ table, col, val });
        return b;
      };
      b.maybeSingle = async () => ({ data: table === "inventory_items" ? state.item : state.count, error: null });
      return b;
    },
    rpc: async (fn: string) => {
      state.rpcs.push(fn);
      if (fn === "inventory_count_leader") return state.leader;
      return { data: null, error: null };
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/signatures/upload-server", () => ({ uploadSignature: async () => ({ path: "x" }) }));
vi.mock("@/lib/inventory/files-server", () => ({ removeItemFiles: async () => ({ removed: [], error: null }) }));
vi.mock("@/lib/inventory/count-screen-data", () => ({ loadCountScreenData: async () => null }));
vi.mock("@/lib/inventory/count-query", () => ({ countOrgIds: () => [HEAD] }));
vi.mock("@/lib/inventory/require-server", async () => {
  const { ActionError } = await import("@/lib/actions/action-error");
  return {
    requireInventoryEdit: async () => ({
      userId: "u1",
      membership: { module_access: { inventory: "edit" } },
      organization: { id: HEAD, parent_id: null, timezone: "Europe/Berlin" },
      company: { id: HEAD },
      depots: [{ id: HEAD, name: "", isHead: true, federal_state: null }],
    }),
    inventoryDbError: (e: { message: string }) => new ActionError(e.message),
  };
});
vi.mock("@/lib/inventory/seal-server", () => ({
  inventurSignatureFolder: (o: string, c: string) => `${o}/inventur/${c}/`,
  removeUnreferencedCountSignature: async () => {},
  sealedInventoryHash: async () => null,
  recordInventorySeal: async (org: string) => {
    state.sealed.push(org);
    return "f".repeat(64);
  },
}));

const { moveItemHereDuringCount, sealCountAgain } = await import("./inventory-counts");

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { digest?: string }).digest ?? (e as Error).message;
  }
  return "ok";
}

beforeEach(() => {
  state.count = { id: COUNT, status: "closed", organization_id: HEAD };
  state.item = null;
  state.leader = { data: true, error: null };
  state.rpcs = [];
  state.sealed = [];
  state.eqs = [];
});

describe("sealCountAgain", () => {
  it("counter cannot seal: no leader — errNoRightsHere, nothing written", async () => {
    state.leader = { data: false, error: null };
    expect(await codeOf(sealCountAgain(COUNT))).toContain("errNoRightsHere");
    expect(state.rpcs).toContain("inventory_count_leader");
    expect(state.sealed).toEqual([]);
  });

  it("role check failure is a refusal, not a seal", async () => {
    state.leader = { data: null, error: { message: "boom" } };
    expect(await codeOf(sealCountAgain(COUNT))).not.toBe("ok");
    expect(state.sealed).toEqual([]);
  });

  it("leader seals on the count's own organization", async () => {
    expect(await sealCountAgain(COUNT)).toEqual({ sealed: true });
    expect(state.sealed).toEqual([HEAD]);
  });
});

describe("moveItemHereDuringCount", () => {
  const ITEM = "66666666-6666-4666-8666-666666666666";
  const input = {
    countId: COUNT,
    itemId: "77777777-7777-4777-8777-777777777777",
    kind: "piece" as const,
    name: "Bohrmaschine",
    number: "INV-7",
    qty: 1,
    unit: "pcs" as const,
    placeId: "88888888-8888-4888-8888-888888888888",
    existingItemId: ITEM,
  };

  it("existing item is read only within the count's company (organization_id bound)", async () => {
    state.count = { id: COUNT, status: "counting", organization_id: HEAD };
    state.item = { id: ITEM, inventory_number: "INV-7" };
    await codeOf(moveItemHereDuringCount(input));
    expect(state.eqs).toContainEqual({ table: "inventory_items", col: "organization_id", val: HEAD });
    expect(state.rpcs).toContain("inventory_move_item_here");
  });
});
