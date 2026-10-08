// Куда передавать и что выбрать у получателя (связанные фирмы, финальное ревью 08.10):
//  • у человека одна фирма — `transferTargets` выходит сразу, без запросов (его зовёт
//    каждая карточка машины и вещи);
//  • возврат вещи, чьё прежнее место в архиве: место выбирают в организации прежней
//    карточки (`target_org` превью) — это локация связанной фирмы с правкой «Инвентаря»,
//    и `inventoryTransferOptions` её пускает; чужую организацию — нет.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: null };
const rpcCalls: string[] = [];
const fromCalls: string[] = [];
let companies: { id: string; name: string }[] = [];

const A = "org-a";
const B = "org-b";
const B2 = "org-b2"; // локация фирмы B — там жила прежняя карточка вещи
const F = "org-f"; // чужая фирма

const ROWS: Record<string, unknown[]> = {
  organization_members: [
    { organization_id: A, is_owner: false, module_access: { inventory: "edit" } },
    { organization_id: B2, is_owner: false, module_access: { inventory: "edit" } },
  ],
  organizations: [
    { id: A, name: "Alpha GmbH", parent_id: null, location_name: null, subscriptions: [] },
    { id: B, name: "Beta GmbH", parent_id: null, location_name: null, subscriptions: [] },
    { id: B2, name: "Beta Süd", parent_id: B, location_name: null, subscriptions: [] },
  ],
  inventory_places: [{ id: "pl-b2", name: "Lager Süd" }],
  inventory_items: [],
};

function fakeDb() {
  return {
    rpc(name: string) {
      rpcCalls.push(name);
      return Promise.resolve({ data: name === "linked_company_ids" ? [B] : null, error: null });
    },
    from(table: string) {
      fromCalls.push(table);
      const builder = {
        select: () => builder,
        eq: () => builder,
        is: () => builder,
        in: () => builder,
        order: () => builder,
        range: () => builder,
        then: (resolve: (r: Result) => unknown) => resolve({ data: ROWS[table] ?? [], error: null }),
      };
      return builder;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/billing/access", () => ({ billingAccessLevel: () => "full" }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async () => {} }));
vi.mock("@/lib/linked/company-orgs-server", () => ({ companyOrgIdsServer: async () => [] }));
vi.mock("@/lib/linked/copy-files-server", () => ({ copyFilesForTransfer: async () => ({ copied: [] }), removeCopies: async () => {} }));
vi.mock("@/lib/linked/tracker-check-server", () => ({ trackerBlockers: async () => [] }));
vi.mock("@/lib/auth/session", () => ({
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  getSessionContext: async () => ({
    userId: "u1",
    organization: { id: A, parent_id: null, timezone: "Europe/Berlin" },
    company: { id: A },
    companies,
    membership: { module_access: { inventory: "edit" } },
  }),
  hasOrgContext: () => true,
  canEditModule: () => true,
  hasModuleEditRight: () => true,
  assertCanWrite: () => {},
}));

const { transferTargets } = await import("./company-transfers");
const { inventoryTransferOptions } = await import("./company-transfer-options");

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { digest?: string }).digest ?? "";
  }
  return "ok";
}

beforeEach(() => {
  rpcCalls.length = 0;
  fromCalls.length = 0;
  companies = [
    { id: A, name: "Alpha GmbH" },
    { id: B, name: "Beta GmbH" },
  ];
});

describe("transferTargets", () => {
  it("одна фирма — пусто и ни одного запроса", async () => {
    companies = [{ id: A, name: "Alpha GmbH" }];
    expect(await transferTargets("inventory_item")).toEqual([]);
    expect(rpcCalls).toEqual([]);
    expect(fromCalls).toEqual([]);
  });

  it("две фирмы — локация связанной фирмы с правкой раздела в списке", async () => {
    const targets = await transferTargets("inventory_item");
    expect(targets.map((x) => x.orgId)).toEqual([B2]);
    expect(targets[0]).toMatchObject({ companyId: B, companyName: "Beta GmbH", locationName: "Beta Süd", isHead: false });
  });
});

describe("inventoryTransferOptions", () => {
  it("возврат: места организации прежней карточки (локация связанной фирмы) отдаются", async () => {
    const res = await inventoryTransferOptions(B2);
    expect(res.places).toEqual([{ id: "pl-b2", name: "Lager Süd" }]);
  });

  it("чужая организация — отказ, мест не читаем", async () => {
    expect(await codeOf(inventoryTransferOptions(F))).toBe("Forbidden");
    expect(fromCalls).not.toContain("inventory_places");
  });
});
