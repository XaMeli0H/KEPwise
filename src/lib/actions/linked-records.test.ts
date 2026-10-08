// «Открыть в фирме …» и экран «переключиться?»: куда переключать, решает сервер по
// СОБСТВЕННЫМ активным членствам, а не клиент и не RLS записи (RLS пускает платформу
// всюду). Клиент Supabase — заглушка, которая честно применяет фильтры `.eq()`:
// иначе тест «неактивное членство» проверял бы заглушку, а не код.
import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "11111111-0000-4000-8000-000000000001";
const OTHER_USER = "11111111-0000-4000-8000-000000000002";
const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001"; // активная (головная фирмы А)
const COMP_B = "bbbbbbbb-0000-4000-8000-000000000001"; // головная фирмы Б
const LOC_B = "bbbbbbbb-0000-4000-8000-0000000000b2"; // локация фирмы Б
const VEH_B = "cccccccc-0000-4000-8000-000000000001";
const VEH_LOC = "cccccccc-0000-4000-8000-000000000002";
const ITEM_B = "dddddddd-0000-4000-8000-000000000001";
const ROOM_B = "eeeeeeee-0000-4000-8000-000000000001"; // комната локации Bremen фирмы Б

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};

function fakeDb() {
  return {
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = [];
      let single = false;
      const result = () => {
        const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
        return single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null };
      };
      const b = {
        select: () => b,
        eq: (c: string, v: unknown) => {
          filters.push((r) => r[c] === v);
          return b;
        },
        in: (c: string, vs: unknown[]) => {
          filters.push((r) => vs.includes(r[c]));
          return b;
        },
        maybeSingle: () => {
          single = true;
          return b;
        },
        then: (res: (r: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej),
      };
      return b;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
// Подписи локаций фирмы вещи (служебный ключ) — у фирмы Б две локации.
vi.mock("@/lib/inventory/locations-server", () => ({
  locationLabelsForHead: async () => [
    { orgId: COMP_B, label: "Beta GmbH" },
    { orgId: LOC_B, label: "Bremen" },
  ],
}));

const session = {
  userId: USER,
  organization: { id: ORG_A, name: "Alpha GmbH", timezone: "Europe/Berlin" },
  company: { id: ORG_A, name: "Alpha GmbH" },
  depots: [{ id: ORG_A }],
  companies: [
    { id: ORG_A, name: "Alpha GmbH" },
    { id: COMP_B, name: "Beta GmbH" },
  ],
};
vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => session }));

// Переключатели — заглушки с тем же исходом, что у настоящих: успех кончается redirect.
const switched: string[] = [];
vi.mock("@/lib/actions/depots", async () => {
  const { redirect } = await import("next/navigation");
  return {
    switchCompany: vi.fn(async (id: string) => {
      switched.push(`company:${id}`);
      redirect("/tools");
    }),
    switchDepot: vi.fn(async (id: string) => {
      switched.push(`depot:${id}`);
      redirect("/tools");
    }),
  };
});

const { openRecordInOtherCompany } = await import("./linked-records");
const { findRecordOrg } = await import("@/lib/linked/history-server");

/** Куда увёл redirect: Next кладёт адрес в digest `NEXT_REDIRECT;<type>;<url>;<status>;`. */
async function redirectedTo(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const digest = (e as { digest?: string }).digest ?? "";
    if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2];
    throw e;
  }
  throw new Error("redirect не случился");
}

const member = (organization_id: string, over: Row = {}): Row => ({
  organization_id,
  user_id: USER,
  is_active: true,
  is_owner: false,
  module_access: { fleet: "view", inventory: "view" },
  ...over,
});

beforeEach(() => {
  switched.length = 0;
  tables = {
    vehicles: [
      { id: VEH_B, organization_id: COMP_B },
      { id: VEH_LOC, organization_id: LOC_B },
    ],
    inventory_items: [{ id: ITEM_B, organization_id: COMP_B, place_id: ROOM_B }],
    inventory_places: [
      { id: ROOM_B, kind: "room", name: "Lager", note: null, archived_at: null, location_org_id: LOC_B, parent_place_id: "p-loc-b" },
    ],
    organizations: [
      { id: ORG_A, name: "Alpha GmbH", parent_id: null, location_name: null },
      { id: COMP_B, name: "Beta GmbH", parent_id: null, location_name: null },
      { id: LOC_B, name: "Beta GmbH", parent_id: COMP_B, location_name: "Bremen" },
    ],
    organization_members: [member(ORG_A)],
  };
});

describe("findRecordOrg — только собственные активные членства", () => {
  it("членства в организации записи нет — null (страница скажет «не найдено»)", async () => {
    expect(await findRecordOrg("vehicle", VEH_B)).toBeNull();
  });

  it("членство чужого человека в той же организации не считается", async () => {
    tables.organization_members.push(member(COMP_B, { user_id: OTHER_USER }));
    expect(await findRecordOrg("vehicle", VEH_B)).toBeNull();
  });

  it("неактивное членство — null", async () => {
    tables.organization_members.push(member(COMP_B, { is_active: false }));
    expect(await findRecordOrg("vehicle", VEH_B)).toBeNull();
  });

  it("членство без права на вид — null (карточка всё равно увела бы домой)", async () => {
    tables.organization_members.push(member(COMP_B, { module_access: { fuel: "edit" } }));
    expect(await findRecordOrg("vehicle", VEH_B)).toBeNull();
  });

  it("активное членство с правом — фирма записи с названием из сессии", async () => {
    tables.organization_members.push(member(COMP_B));
    expect(await findRecordOrg("vehicle", VEH_B)).toEqual({
      orgId: COMP_B, companyId: COMP_B, companyName: "Beta GmbH", placeName: null,
    });
    expect(await findRecordOrg("inventory_item", ITEM_B)).toMatchObject({ orgId: COMP_B });
  });

  it("вещь — головная фирмы и полная подпись места; членство в локации фирмы тоже годится", async () => {
    tables.organization_members.push(member(LOC_B));
    expect(await findRecordOrg("inventory_item", ITEM_B)).toEqual({
      orgId: COMP_B, companyId: COMP_B, companyName: "Beta GmbH", placeName: "Bremen · Lager",
    });
  });

  it("вещь: членство в фирме без права «Инвентаря» — null", async () => {
    tables.organization_members.push(member(LOC_B, { module_access: { fleet: "edit" } }));
    expect(await findRecordOrg("inventory_item", ITEM_B)).toBeNull();
  });

  it("запись в локации — головная фирмы для switchCompany и название локации", async () => {
    tables.organization_members.push(member(LOC_B));
    expect(await findRecordOrg("vehicle", VEH_LOC)).toEqual({
      orgId: LOC_B, companyId: COMP_B, companyName: "Beta GmbH", placeName: "Bremen",
    });
  });

  it("не uuid — null без запросов", async () => {
    expect(await findRecordOrg("vehicle", "../etc")).toBeNull();
  });
});

describe("openRecordInOtherCompany", () => {
  it("нет членства — не переключает, ведёт на карточку (там «не найдено»)", async () => {
    expect(await redirectedTo(openRecordInOtherCompany("vehicle", VEH_B))).toBe(`/fleet/${VEH_B}`);
    expect(switched).toEqual([]);
  });

  it("неактивное членство — не переключает", async () => {
    tables.organization_members.push(member(COMP_B, { is_active: false }));
    expect(await redirectedTo(openRecordInOtherCompany("vehicle", VEH_B))).toBe(`/fleet/${VEH_B}`);
    expect(switched).toEqual([]);
  });

  it("запись в фирме, где человек член, — switchCompany(головная) и сразу карточка записи", async () => {
    tables.organization_members.push(member(COMP_B));
    expect(await redirectedTo(openRecordInOtherCompany("vehicle", VEH_B))).toBe(`/fleet/${VEH_B}`);
    expect(switched).toEqual([`company:${COMP_B}`]);
  });

  it("вещь — карточка инвентаря", async () => {
    tables.organization_members.push(member(COMP_B));
    expect(await redirectedTo(openRecordInOtherCompany("inventory_item", ITEM_B))).toBe(`/inventory/${ITEM_B}`);
    expect(switched).toEqual([`company:${COMP_B}`]);
  });

  it("запись в локации ЭТОЙ фирмы — switchDepot, а не смена фирмы", async () => {
    const LOC_A = "aaaaaaaa-0000-4000-8000-0000000000a2";
    const VEH_A2 = "cccccccc-0000-4000-8000-0000000000a2";
    tables.organizations.push({ id: LOC_A, name: "Alpha GmbH", parent_id: ORG_A, location_name: "Süd" });
    tables.vehicles.push({ id: VEH_A2, organization_id: LOC_A });
    tables.organization_members.push(member(LOC_A));
    session.depots.push({ id: LOC_A });
    try {
      expect(await redirectedTo(openRecordInOtherCompany("vehicle", VEH_A2))).toBe(`/fleet/${VEH_A2}`);
      expect(switched).toEqual([`depot:${LOC_A}`]);
    } finally {
      session.depots.pop();
    }
  });

  it("мусор вместо id или вида — /tools, без запросов и переключений", async () => {
    expect(await redirectedTo(openRecordInOtherCompany("vehicle", "/\\evil.com"))).toBe("/tools");
    expect(await redirectedTo(openRecordInOtherCompany("employee" as never, VEH_B))).toBe("/tools");
    expect(switched).toEqual([]);
  });
});
