// Живой опрос KEPgeo (спек speed § 5.5): путь фото в ответе — только тот, что
// прошёл бы сверку папки при подписи на странице (фото ЭТОГО водителя под
// локациями компании). Чужой или кривой путь в ответ не уходит.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const fleet = [
  { id: "v1", plate_number: "B-KP 1", driver_name: "Anna", driver_id: "e1", driver_photo_path: `${ORG}/employees/e1/a.jpg`, is_archived: false },
  { id: "v2", plate_number: "B-KP 2", driver_name: "Bernd", driver_id: "e2", driver_photo_path: `${OTHER}/employees/e2/b.jpg`, is_archived: false },
  { id: "v3", plate_number: "B-KP 3", driver_name: "Cem", driver_id: "e3", driver_photo_path: `${ORG}/employees/e1/a.jpg`, is_archived: false },
  { id: "v4", plate_number: "B-KP 4", driver_name: "Dana", driver_id: null, driver_photo_path: `${ORG}/employees/e4/d.jpg`, is_archived: false },
];
const rows = fleet.map((v, i) => ({ external_id: `veh_${i + 1}`, plate: v.plate_number, vehicle_id: v.id, lat: 52.5, lon: 13.4, course_deg: null, speed_kmh: 0, ignition: false, moving: false, fixed_at: "2026-10-16T09:00:00Z" }));

// Карта по нескольким организациям (29.10, «Hauptstandort»): точки — одним `in`, парк —
// RPC на каждую. По умолчанию — одна организация ORG, как у обычной локации.
const DEPOT = "22222222-2222-4222-8222-222222222222";
let byOrg: Record<string, { rows: typeof rows; fleet: typeof fleet }> = {};
const asked: { in: string[][]; rpc: string[] } = { in: [], rpc: [] };
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        in: (_col: string, ids: string[]) => {
          asked.in.push(ids);
          return { order: async () => ({ data: ids.flatMap((id) => byOrg[id]?.rows ?? (id === ORG ? rows : [])) }) };
        },
      }),
    }),
    rpc: async (_fn: string, a: { p_org: string }) => {
      asked.rpc.push(a.p_org);
      return { data: byOrg[a.p_org]?.fleet ?? (a.p_org === ORG ? fleet : []) };
    },
  }),
}));
let flagRow: { data: unknown; error: { message: string } | null } = { data: null, error: null };
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: [ORG], error: null }),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => flagRow }) }) }),
  }),
}));

const { kepgeoEnabledFor, kepgeoFlagRead, readKepgeoLive } = await import("./positions-query");

describe("readKepgeoLive — путь фото только после сверки папки", () => {
  it("свой путь — остаётся; чужая локация, чужая папка, без водителя — null; ссылок нет", async () => {
    const { points } = await readKepgeoLive({ id: ORG, parent_id: null }, new Date("2026-10-16T10:00:00Z"));
    const byId = new Map(points.map((p) => [p.vehicleId, p]));
    expect(byId.get("v1")).toMatchObject({ driverPhotoPath: `${ORG}/employees/e1/a.jpg`, driverPhotoUrl: null });
    expect(byId.get("v2")?.driverPhotoPath).toBeNull();
    expect(byId.get("v3")?.driverPhotoPath).toBeNull();
    expect(byId.get("v4")?.driverPhotoPath).toBeNull();
    expect(points.every((p) => p.driverPhotoUrl === null)).toBe(true);
  });
});

describe("карта «Hauptstandort» — машины всех депо", () => {
  it("точки и парк читаются по каждой организации, у точки — её депо", async () => {
    byOrg = {
      [ORG]: { rows: [], fleet: [] },
      [DEPOT]: {
        rows: [{ ...rows[0], external_id: "veh_9", plate: "B-DP 9", vehicle_id: "d9" }],
        fleet: [{ id: "d9", plate_number: "B-DP 9", driver_name: "Eva", driver_id: null, driver_photo_path: null as unknown as string, is_archived: false }],
      },
    };
    asked.in = [];
    asked.rpc = [];
    const { points } = await readKepgeoLive({ id: ORG, parent_id: null }, new Date("2026-10-16T10:00:00Z"), [ORG, DEPOT]);
    expect(asked.in).toEqual([[ORG, DEPOT]]);
    expect(asked.rpc.sort()).toEqual([ORG, DEPOT].sort());
    expect(points).toHaveLength(1);
    expect(points[0]).toMatchObject({ vehicleId: "d9", orgId: DEPOT, driverName: "Eva", unmatched: null });
    byOrg = {};
  });

  it("без списка — только своя организация (обычная локация)", async () => {
    asked.in = [];
    await readKepgeoLive({ id: ORG, parent_id: null }, new Date("2026-10-16T10:00:00Z"));
    expect(asked.in).toEqual([[ORG]]);
  });
});

describe("kepgeoFlagRead — сбой базы отличим от «выключено»", () => {
  it("ошибка базы — \"error\"; страницы и гарды (kepgeoEnabledFor) видят «нет», как раньше", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    flagRow = { data: null, error: { message: "timeout" } };
    await expect(kepgeoFlagRead("org-err")).resolves.toBe("error");
    await expect(kepgeoEnabledFor("org-err")).resolves.toBe(false);
  });

  it("флаг есть — true; нет — false", async () => {
    flagRow = { data: { kepgeo_enabled: true }, error: null };
    await expect(kepgeoFlagRead("org-on")).resolves.toBe(true);
    await expect(kepgeoEnabledFor("org-on")).resolves.toBe(true);
    flagRow = { data: { kepgeo_enabled: false }, error: null };
    await expect(kepgeoFlagRead("org-off")).resolves.toBe(false);
  });
});
