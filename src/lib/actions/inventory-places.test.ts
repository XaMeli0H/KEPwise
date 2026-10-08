// Места «Инвентаря» фирмы (спек 2026-10-08 § 4): строка места пишется на головную
// организацию, комната — под место-локацию с её локацией; «Изменить, где место» —
// функция базы, её отказы — понятные коды.
import { beforeEach, describe, expect, it, vi } from "vitest";

const HEAD = "11111111-1111-4111-8111-111111111111";
const DEPOT = "22222222-2222-4222-8222-222222222222";
const LOC_PLACE = "33333333-3333-4333-8333-333333333333";
const ROOM = "44444444-4444-4444-8444-444444444444";

type Insert = { table: string; row: Record<string, unknown> };
const inserts: Insert[] = [];
const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
const filters: [string, string, unknown][] = [];
let placeRow: Record<string, unknown> | null = null;
let rpcError: { message: string; code?: string; details?: string | null } | null = null;

function fakeDb() {
  return {
    from(table: string) {
      let inserted: Record<string, unknown> | null = null;
      const b = {
        select: () => b,
        insert: (row: Record<string, unknown>) => {
          inserted = row;
          inserts.push({ table, row });
          return b;
        },
        eq: (c: string, v: unknown) => {
          filters.push([table, c, v]);
          return b;
        },
        maybeSingle: async () => ({ data: placeRow, error: null }),
        single: async () => ({ data: inserted ? { id: ROOM } : placeRow, error: null }),
      };
      return b;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      return { data: null, error: rpcError };
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/inventory/files-server", () => ({ removeItemFiles: async () => ({ removed: [], error: null }) }));
vi.mock("@/lib/storage/uploaded-object-server", () => ({
  assertUploadedObject: async () => {},
  removeUploadedObject: async () => {},
}));
vi.mock("@/lib/auth/session", () => ({
  // Человек в депо: активная организация — депо, фирма — головная.
  getSessionContext: async () => ({
    userId: "u1",
    organization: { id: DEPOT, parent_id: HEAD, timezone: "Europe/Berlin" },
    company: { id: HEAD },
    membership: { module_access: { inventory: "edit" } },
  }),
  hasOrgContext: () => true,
  moduleEditRightIgnoringScope: () => true,
  canWrite: () => true,
  SubscriptionReadOnlyError: class extends Error {},
}));

const { createPlace, relocatePlace, setItemFile } = await import("./inventory");

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { digest?: string }).digest ?? (e as Error).message;
  }
  return "ok";
}

beforeEach(() => {
  inserts.length = 0;
  rpcs.length = 0;
  filters.length = 0;
  placeRow = { id: LOC_PLACE };
  rpcError = null;
});

describe("createPlace", () => {
  it("createPlace room inserts head org and parent", async () => {
    expect(await createPlace({ kind: "room", parentPlaceId: LOC_PLACE, name: "  Склад ", note: "" })).toEqual({ id: ROOM });
    expect(inserts).toEqual([
      {
        table: "inventory_places",
        // Локацию комнате ставит страж базы от родителя: колонки location_org_id
        // клиенту не выдано (grant 240), в вставке её нет.
        row: { organization_id: HEAD, kind: "room", parent_place_id: LOC_PLACE, name: "Склад", note: null },
      },
    ]);
  });

  it("комната без родителя — в место-локацию активной локации (среди мест головной)", async () => {
    await createPlace({ kind: "room", name: "Офис 1" });
    expect(filters).toContainEqual(["inventory_places", "organization_id", HEAD]);
    expect(filters).toContainEqual(["inventory_places", "kind", "location"]);
    expect(filters).toContainEqual(["inventory_places", "location_org_id", DEPOT]);
    expect(inserts[0].row).toEqual({ organization_id: HEAD, kind: "room", parent_place_id: LOC_PLACE, name: "Офис 1", note: null });
  });

  it("общее место — без родителя и локации", async () => {
    await createPlace({ kind: "shared", name: "Гараж" });
    expect(inserts[0].row).toEqual({ organization_id: HEAD, kind: "shared", parent_place_id: null, name: "Гараж", note: null });
  });

  it("места-локации активной локации не видно — errNoRightsHere, без вставки", async () => {
    placeRow = null;
    expect(await codeOf(createPlace({ kind: "room", name: "X" }))).toBe("errNoRightsHere");
    expect(inserts).toEqual([]);
  });

  it("родитель не uuid — отказ до вставки", async () => {
    expect(await codeOf(createPlace({ kind: "room", parentPlaceId: "../x", name: "X" }))).toBe("errRecordGone");
    expect(inserts).toEqual([]);
  });

  it("место-локацию руками не создать", async () => {
    expect(await codeOf(createPlace({ kind: "location" as never, name: "X" }))).toBe("errValueUnsupported");
    expect(inserts).toEqual([]);
  });

  it("пустое имя — invErrPlaceNameInvalid", async () => {
    expect(await codeOf(createPlace({ kind: "shared", name: "   " }))).toBe("invErrPlaceNameInvalid");
  });
});

describe("relocatePlace", () => {
  it("комната → общее место: функция базы без локации", async () => {
    await relocatePlace(ROOM, { kind: "shared" });
    expect(rpcs).toEqual([
      { fn: "inventory_relocate_place", args: { p_place: ROOM, p_kind: "shared", p_location_org: null } },
    ]);
  });

  it("в комнату другой локации — с id локации", async () => {
    await relocatePlace(ROOM, { kind: "room", locationOrgId: HEAD });
    expect(rpcs[0].args).toEqual({ p_place: ROOM, p_kind: "room", p_location_org: HEAD });
  });

  it("relocatePlace maps place_in_count to invErrPlaceInCount", async () => {
    rpcError = { message: "place_in_count", code: "P0001", details: "Inventur 2026" };
    expect(await codeOf(relocatePlace(ROOM, { kind: "shared" }))).toBe("invErrPlaceInCount");
  });

  it("имя занято в новом родителе — invErrPlaceNameTaken; место-локация — invErrPlaceIsLocation", async () => {
    rpcError = { message: "place_name_taken", code: "P0001" };
    expect(await codeOf(relocatePlace(ROOM, { kind: "shared" }))).toBe("invErrPlaceNameTaken");
    rpcError = { message: "place_is_location", code: "P0001" };
    expect(await codeOf(relocatePlace(ROOM, { kind: "shared" }))).toBe("invErrPlaceIsLocation");
  });

  it("место другой фирмы человека (не на головной сессии) — errRecordGone, функция не зовётся", async () => {
    placeRow = null;
    expect(await codeOf(relocatePlace(ROOM, { kind: "shared" }))).toBe("errRecordGone");
    expect(filters).toContainEqual(["inventory_places", "id", ROOM]);
    expect(filters).toContainEqual(["inventory_places", "organization_id", HEAD]);
    expect(rpcs).toEqual([]);
  });

  it("мусор вместо цели — отказ без вызова базы", async () => {
    expect(await codeOf(relocatePlace(ROOM, { kind: "room", locationOrgId: "x" }))).toBe("errRecordGone");
    expect(await codeOf(relocatePlace(ROOM, { kind: "location" } as never))).toBe("errValueUnsupported");
    expect(rpcs).toEqual([]);
  });
});

describe("setItemFile — чек не уезжает в фото", () => {
  const ITEM = "55555555-5555-4555-8555-555555555555";
  const PHOTO = `${HEAD}/inventory/${ITEM}/1759-aa-photo.jpg`;
  const RECEIPT = `${HEAD}/inventory/${ITEM}/1759-bb-receipt.pdf`;

  it("путь чека в слот фото (и наоборот) — Forbidden, без записи", async () => {
    placeRow = { id: ITEM, status: "active", photo_path: PHOTO, receipt_path: RECEIPT };
    expect(await codeOf(setItemFile(ITEM, "photo", RECEIPT))).toBe("Forbidden");
    expect(await codeOf(setItemFile(ITEM, "receipt", PHOTO))).toBe("Forbidden");
    // Строка вещи ищется на головной фирмы.
    expect(filters).toContainEqual(["inventory_items", "organization_id", HEAD]);
  });

  it("тот же путь в своём слоте — ничего не меняет", async () => {
    placeRow = { id: ITEM, status: "active", photo_path: PHOTO, receipt_path: RECEIPT };
    expect(await codeOf(setItemFile(ITEM, "receipt", RECEIPT))).toBe("ok");
  });
});
