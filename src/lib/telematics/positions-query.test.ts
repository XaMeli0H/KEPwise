// Живой опрос KEPgeo (спек speed § 5.5): путь фото в ответе — только тот, что
// прошёл бы сверку папки при подписи на странице (фото ЭТОГО водителя под
// локациями компании). Чужой или кривой путь в ответ не уходит.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const fleet = [
  { id: "v1", plate_number: "B-KP 1", fleet_number: "01", driver_name: "Anna", driver_id: "e1", driver_photo_path: `${ORG}/employees/e1/a.jpg`, is_archived: false },
  { id: "v2", plate_number: "B-KP 2", fleet_number: "02", driver_name: "Bernd", driver_id: "e2", driver_photo_path: `${OTHER}/employees/e2/b.jpg`, is_archived: false },
  { id: "v3", plate_number: "B-KP 3", fleet_number: "03", driver_name: "Cem", driver_id: "e3", driver_photo_path: `${ORG}/employees/e1/a.jpg`, is_archived: false },
  { id: "v4", plate_number: "B-KP 4", fleet_number: "04", driver_name: "Dana", driver_id: null, driver_photo_path: `${ORG}/employees/e4/d.jpg`, is_archived: false },
];
const rows = fleet.map((v, i) => ({ external_id: `veh_${i + 1}`, plate: v.plate_number, vehicle_id: v.id, lat: 52.5, lon: 13.4, course_deg: null, speed_kmh: 0, ignition: false, moving: false, fixed_at: "2026-10-16T09:00:00Z" }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: rows }) }) }) }),
    rpc: async () => ({ data: fleet }),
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
