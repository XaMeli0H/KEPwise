// Куда передавать и что выбрать у получателя (связанные фирмы, финальное ревью 08.10;
// инвентарь фирмы — 243):
//  • у человека одна фирма — `transferTargets` выходит сразу, без запросов (его зовёт
//    каждая карточка машины и вещи);
//  • вещь передаётся в ФИРМУ: строка списка — её головная (там лежит инвентарь, 240),
//    даже если человек состоит только в её локации;
//  • места получателя — только те, что человек правит (как база, 243): место-локация и
//    комнаты локаций, где он член с правкой «Инвентаря», и общие места фирмы; подписи —
//    полные («Beta Süd · Lager Süd»), уровень локации — по числу локаций фирмы;
//  • позиции по количеству — тоже только в таких местах;
//  • чужая организация или локация вместо фирмы — отказ, мест не читаем.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: null };
const rpcCalls: string[] = [];
const fromCalls: string[] = [];
const labelCalls: string[] = [];
let companies: { id: string; name: string }[] = [];
let allScope = false;

const A = "org-a";
const B = "org-b";
const B2 = "org-b2"; // локация фирмы B — человек состоит только в ней
const F = "org-f"; // чужая фирма

const place = (id: string, kind: string, name: string | null, loc: string | null, parent: string | null = null) => ({
  id,
  kind,
  name,
  note: null,
  archived_at: null,
  location_org_id: loc,
  parent_place_id: parent,
});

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
  // RLS отдаёт видимые места; среди них — место головной B, где человек не член
  // (например, у него «смотреть» по фирме через общее место — здесь неважно: правки нет).
  inventory_places: [
    place("loc-b", "location", null, B),
    place("room-b", "room", "Lager", B, "loc-b"),
    place("loc-b2", "location", null, B2),
    place("room-b2", "room", "Lager Süd", B2, "loc-b2"),
    place("shared", "shared", "Garage", null),
  ],
  inventory_items: [
    { id: "st-b", name: "Papier", inventory_number: "P-1", place_id: "room-b" },
    { id: "st-b2", name: "Papier Süd", inventory_number: "P-2", place_id: "room-b2" },
    { id: "st-g", name: "Öl", inventory_number: "Ö-1", place_id: "shared" },
  ],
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

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/billing/access", () => ({ billingAccessLevel: () => "full" }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async () => {} }));
vi.mock("@/lib/linked/company-orgs-server", () => ({ companyOrgIdsServer: async () => [] }));
vi.mock("@/lib/linked/copy-files-server", () => ({ copyFilesForTransfer: async () => ({ copied: [] }), removeCopies: async () => {} }));
vi.mock("@/lib/linked/tracker-check-server", () => ({ trackerBlockers: async () => [] }));
vi.mock("@/lib/inventory/locations-server", () => ({
  locationLabelsForHead: async (head: string) => {
    labelCalls.push(head);
    return [
      { orgId: B, label: "Beta GmbH" },
      { orgId: B2, label: "Beta Süd" },
    ];
  },
}));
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
  canEditModule: () => !allScope,
  hasModuleEditRight: () => true,
  moduleEditRightIgnoringScope: () => true,
  canWrite: () => true,
  SubscriptionReadOnlyError: class extends Error {},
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
  labelCalls.length = 0;
  allScope = false;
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

  it("две фирмы — связанная фирма одной строкой, её головная, хотя человек член только локации", async () => {
    const targets = await transferTargets("inventory_item");
    expect(targets).toEqual([{ orgId: B, companyId: B, companyName: "Beta GmbH", locationName: "", isHead: true }]);
  });
});

describe("inventoryTransferOptions", () => {
  it("места получателя — только с правкой, полной подписью, место-локация с комнатами, затем общие", async () => {
    const res = await inventoryTransferOptions(B);
    expect(res.places).toEqual([
      { id: "loc-b2", name: "Beta Süd" },
      { id: "room-b2", name: "Beta Süd · Lager Süd" },
      { id: "shared", name: "Garage" },
    ]);
    expect(labelCalls).toEqual([B]);
  });

  it("позиции по количеству — только в местах с правкой", async () => {
    const res = await inventoryTransferOptions(B);
    expect(res.stockItems.map((s) => s.id)).toEqual(["st-b2", "st-g"]);
  });

  it("«Все локации» не закрывают выбор (инвентарь общий на фирму)", async () => {
    allScope = true;
    expect((await inventoryTransferOptions(B)).places.length).toBe(3);
  });

  it("локация фирмы вместо фирмы — отказ: получатель вещи — головная", async () => {
    expect(await codeOf(inventoryTransferOptions(B2))).toBe("Forbidden");
    expect(fromCalls).not.toContain("inventory_places");
  });

  it("чужая организация — отказ, мест не читаем", async () => {
    expect(await codeOf(inventoryTransferOptions(F))).toBe("Forbidden");
    expect(fromCalls).not.toContain("inventory_places");
  });
});
