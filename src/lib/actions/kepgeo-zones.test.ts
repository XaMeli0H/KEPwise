import { beforeEach, describe, expect, it, vi } from "vitest";

// Тип места зоны живёт в kepgeo_zone_kinds (миграция 277): читается и пишется
// сервисным ключом после гарда, провайдеру тип не уходит.

const call = vi.fn();
const finish = vi.fn(async () => true);
const upsert = vi.fn();
const kindsSelectIn = vi.fn();
const kindsDeleteSelect = vi.fn();
const logInsert = vi.fn();
const eqCalls: Array<[string, unknown]> = [];

vi.mock("@/lib/telematics/kepgeo-guard", () => ({
  firmContext: vi.fn(async () => ({
    session: { userId: "u1", email: "a@b.c", profile: { full_name: "Anna" }, organization: { id: "org1" } },
    connOrgId: "org1",
    config: {},
    call,
  })),
  isDepotScope: vi.fn(() => false),
  scopePositions: vi.fn(async () => []),
  toActionError: (e: unknown) => e,
}));
vi.mock("@/lib/telematics/kepgeo-log", () => ({ finishCommandLog: (...a: unknown[]) => (finish as (...x: unknown[]) => unknown)(...a) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "kepgeo_command_log") {
        return { insert: (row: unknown) => (logInsert(row), { select: () => ({ single: async () => ({ data: { id: "L1" }, error: null }) }) }) };
      }
      return {
        select: () => ({ eq: (c: string, v: unknown) => (eqCalls.push([c, v]), { in: kindsSelectIn }) }),
        upsert,
        delete: () => ({
          eq: (c: string, v: unknown) => (eqCalls.push([c, v]), { eq: (c2: string, v2: unknown) => (eqCalls.push([c2, v2]), { select: kindsDeleteSelect }) }),
        }),
      };
    },
  }),
}));

import { createZone, deleteZone, listZones, updateZone } from "./kepgeo-zones";

const zoneBody = { id: "9", name: "Дом", lat: 50, lon: 8, radiusM: 60, vehicleIds: [] };
const prev = { name: "Дом", lat: 50, lon: 8, radiusM: 60 };

beforeEach(() => {
  vi.clearAllMocks();
  eqCalls.length = 0;
  upsert.mockResolvedValue({ error: null });
  kindsDeleteSelect.mockResolvedValue({ data: [{ zone_id: "9" }], error: null });
});

describe("зоны KEPgeo: тип места", () => {
  it("listZones сшивает kind по zone_id, без строки — null", async () => {
    call.mockResolvedValue({ status: 200, body: [{ ...zoneBody, id: "1" }, { ...zoneBody, id: "2" }] });
    kindsSelectIn.mockResolvedValue({ data: [{ zone_id: "1", kind: "depot" }], error: null });
    const zones = await listZones();
    expect(zones.map((z) => z.kind)).toEqual(["depot", null]);
    expect(eqCalls).toContainEqual(["organization_id", "org1"]);
  });

  it("createZone не шлёт kind провайдеру и пишет тип по id из ответа", async () => {
    call.mockResolvedValue({ status: 201, body: zoneBody });
    const r = await createZone({ name: "Дом", kind: "home", lat: 50, lon: 8, radiusM: 60 });
    expect(call.mock.calls[0][2]).not.toHaveProperty("kind");
    expect(upsert).toHaveBeenCalledWith({ organization_id: "org1", zone_id: "9", kind: "home", icon: null, color: null }, { onConflict: "organization_id,zone_id" });
    expect(r.kindSaved).toBe(true);
    expect(r.zone.id).toBe("9");
    // § 5.3: в журнале команд — и тип места.
    expect(finish).toHaveBeenCalledWith(expect.anything(), "L1", "ok", "create Дом r=60 kind=home");
  });

  it("createZone: upsert упал → kindSaved:false, зона возвращена", async () => {
    call.mockResolvedValue({ status: 201, body: zoneBody });
    upsert.mockResolvedValue({ error: { message: "boom" } });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await createZone({ name: "Дом", kind: "home", lat: 50, lon: 8, radiusM: 60 });
    expect(r.kindSaved).toBe(false);
    expect(r.zone.id).toBe("9");
    spy.mockRestore();
  });

  it("createZone: ответ без тела → id пустой, kindSaved:false, тип не пишется", async () => {
    call.mockResolvedValue({ status: 201, body: null });
    const r = await createZone({ name: "Дом", kind: "home", lat: 50, lon: 8, radiusM: 60 });
    expect(r.kindSaved).toBe(false);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("updateZone: геометрия не менялась → ctx.call не вызван, журнал не писан, upsert есть", async () => {
    const r = await updateZone("9", { name: "Дом", kind: "workshop", lat: 50, lon: 8, radiusM: 60 }, prev);
    expect(call).not.toHaveBeenCalled();
    expect(logInsert).not.toHaveBeenCalled();
    expect(upsert).toHaveBeenCalledWith({ organization_id: "org1", zone_id: "9", kind: "workshop", icon: null, color: null }, { onConflict: "organization_id,zone_id" });
    expect(r.kindSaved).toBe(true);
  });

  it("updateZone: радиус изменился → PUT без kind, затем upsert", async () => {
    call.mockResolvedValue({ status: 200, body: zoneBody });
    await updateZone("9", { name: "Дом", kind: "home", lat: 50, lon: 8, radiusM: 120 }, prev);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0][0]).toBe("PUT");
    expect(call.mock.calls[0][2]).not.toHaveProperty("kind");
    expect(logInsert).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(expect.anything(), "L1", "ok", "update Дом r=120 kind=home");
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("updateZone: зона из веба с пробелом в имени и дробным радиусом, меняется только тип → без PUT и журнала", async () => {
    const r = await updateZone("9", { name: "Дом ", kind: "home", lat: 50, lon: 8, radiusM: 60.4 }, { ...prev, name: "Дом ", radiusM: 60.4 });
    expect(call).not.toHaveBeenCalled();
    expect(logInsert).not.toHaveBeenCalled();
    expect(r.kindSaved).toBe(true);
  });

  it("deleteZone стирает строку типа с .select и фильтром по организации", async () => {
    call.mockResolvedValue({ status: 204, body: null });
    await deleteZone("9");
    expect(kindsDeleteSelect).toHaveBeenCalled();
    expect(eqCalls).toContainEqual(["organization_id", "org1"]);
    expect(eqCalls).toContainEqual(["zone_id", "9"]);
  });

  it("listZones: значок и цвет читаются только у «Другого», незнакомые — null", async () => {
    call.mockResolvedValue({ status: 200, body: [1, 2, 3, 4].map((n) => ({ ...zoneBody, id: String(n) })) });
    kindsSelectIn.mockResolvedValue({
      data: [
        { zone_id: "1", kind: "other", icon: "fuel", color: "red" },
        { zone_id: "2", kind: "other", icon: "rocket", color: "beige" },
        { zone_id: "3", kind: "depot", icon: "fuel", color: "red" },
        { zone_id: "4", kind: "other", icon: null, color: null },
      ],
      error: null,
    });
    const zones = await listZones();
    expect(zones.map((z) => [z.kind, z.icon, z.color])).toEqual([
      ["other", "fuel", "red"],
      ["other", null, null],
      ["depot", null, null],
      ["other", null, null],
    ]);
    expect(eqCalls).toContainEqual(["organization_id", "org1"]);
  });

  it("createZone «Другое» со значком и цветом: в upsert и журнал, провайдеру — нет", async () => {
    call.mockResolvedValue({ status: 201, body: zoneBody });
    const r = await createZone({ name: "Дом", kind: "other", icon: "droplets", color: "teal", lat: 50, lon: 8, radiusM: 60 });
    expect(call.mock.calls[0][2]).toEqual({ name: "Дом", lat: 50, lon: 8, radiusM: 60 });
    expect(upsert).toHaveBeenCalledWith(
      { organization_id: "org1", zone_id: "9", kind: "other", icon: "droplets", color: "teal" },
      { onConflict: "organization_id,zone_id" },
    );
    expect(r.zone).toMatchObject({ kind: "other", icon: "droplets", color: "teal" });
    expect(finish).toHaveBeenCalledWith(expect.anything(), "L1", "ok", "create Дом r=60 kind=other icon=droplets color=teal");
  });

  it("createZone: значок и цвет у не-«Другого» отбрасываются", async () => {
    call.mockResolvedValue({ status: 201, body: zoneBody });
    await createZone({ name: "Дом", kind: "depot", icon: "fuel", color: "red", lat: 50, lon: 8, radiusM: 60 });
    expect(upsert).toHaveBeenCalledWith({ organization_id: "org1", zone_id: "9", kind: "depot", icon: null, color: null }, { onConflict: "organization_id,zone_id" });
    expect(finish).toHaveBeenCalledWith(expect.anything(), "L1", "ok", "create Дом r=60 kind=depot");
  });

  it("updateZone: сменился только значок/цвет → без провайдера и журнала, upsert с видом", async () => {
    const r = await updateZone("9", { name: "Дом", kind: "other", icon: "coffee", color: "indigo", lat: 50, lon: 8, radiusM: 60 }, prev);
    expect(call).not.toHaveBeenCalled();
    expect(logInsert).not.toHaveBeenCalled();
    expect(upsert).toHaveBeenCalledWith(
      { organization_id: "org1", zone_id: "9", kind: "other", icon: "coffee", color: "indigo" },
      { onConflict: "organization_id,zone_id" },
    );
    expect(r.kindSaved).toBe(true);
  });
});
