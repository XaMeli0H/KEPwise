// «Отвязать» комнату KEPgeo (/qa 26.09, U1): комната, привязанная не к той
// фирме, раньше оставалась у неё навсегда, а «Подключить» у ошибочной фирмы
// выдало бы ей ключ `/v1` к машинам пилота. Сторож держит три обещания:
//  1. доступ фирмы гасится ДО разрыва связи (подключение, точки, флаг, ключ);
//  2. атрибут комнаты в KEPgeo снимается ПУСТОЙ СТРОКОЙ — `null` Telematic
//     читает как «поле не меняли» (Pydantic `is not None`), связь осталась бы;
//  3. `kepgeo_room_id` фирмы обнуляется последним — упавший шаг посередине
//     оставляет связь видимой, и кнопку можно нажать ещё раз.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Op = { table: string; op: string; payload?: unknown; filters: [string, unknown][] };
const ops: Op[] = [];
const hostCalls: string[] = [];
let orgRow: { id: string; name: string; parent_id: string | null; kepgeo_enabled: boolean; kepgeo_room_id: number | null };
let rooms: { id: number; kepwiseOrgId: string | null; name?: string }[];
/** Последняя строка журнала привязки этой комнаты (U2: там прежнее имя). */
let logRow: { reason: string } | null;

function fakeDb() {
  return {
    from(table: string) {
      const op: Op = { table, op: "select", filters: [] };
      let one = false;
      const builder = {
        select: () => {
          if (!ops.includes(op)) ops.push(op);
          return builder;
        },
        insert: (payload: unknown) => { op.op = "insert"; op.payload = payload; ops.push(op); return builder; },
        update: (payload: unknown) => { op.op = "update"; op.payload = payload; ops.push(op); return builder; },
        upsert: (payload: unknown) => { op.op = "upsert"; op.payload = payload; ops.push(op); return builder; },
        delete: () => { op.op = "delete"; ops.push(op); return builder; },
        eq: (col: string, v: unknown) => { op.filters.push([col, v]); return builder; },
        in: (col: string, v: unknown) => { op.filters.push([col, v]); return builder; },
        like: (col: string, v: unknown) => { op.filters.push([col, v]); return builder; },
        order: () => builder,
        limit: () => builder,
        maybeSingle: () => { one = true; return builder; },
        single: () => { one = true; return builder; },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) =>
          resolve({
            data: one
              ? table === "organizations"
                ? orgRow
                : table === "platform_access_log"
                  ? logRow
                  : null
              : op.op === "delete"
                ? [{ id: "s1" }]
                : [],
            error: null,
          }),
      };
      return builder;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/platform-guard", () => ({
  requirePlatform: async () => ({ userId: "u-platform", email: "owner@kepwise.de" }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/lib/platform/secrets", () => ({
  getOrgSecret: async () => JSON.stringify({ apiKey: "kg_live_wrong_firm" }),
  invalidateOrgSecretCache: () => {},
}));
vi.mock("@/lib/telematics/positions-sync", () => ({
  clearCompanyPositions: async (orgId: string) => {
    ops.push({ table: "vehicle_positions", op: "clear", filters: [["organization_id", orgId]] });
  },
}));
vi.mock("@/lib/telematics/kepgeo-host", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/telematics/kepgeo-host")>();
  return {
    ...real,
    kepgeoHost: async () => ({
      listRooms: async () => rooms,
      updateRoom: async (id: number, patch: { kepwiseOrgId?: string | null }) => {
        hostCalls.push(`update:${id}:${JSON.stringify(patch)}`);
        ops.push({ table: "kepgeo", op: "updateRoom", payload: patch, filters: [] });
        return { id, kepwiseOrgId: patch.kepwiseOrgId || null };
      },
    }),
  };
});

const { unlinkOrgRoom } = await import("./platform-kepgeo");

beforeEach(() => {
  ops.length = 0;
  hostCalls.length = 0;
  orgRow = { id: "org-wrong", name: "Falsche GmbH", parent_id: null, kepgeo_enabled: true, kepgeo_room_id: 67 };
  rooms = [{ id: 67, kepwiseOrgId: "org-wrong" }];
  logRow = null;
});

describe("unlinkOrgRoom — обратный путь «привязал не той фирме»", () => {
  it("снимает атрибут комнаты пустой строкой, не null", async () => {
    const r = await unlinkOrgRoom("org-wrong");
    expect(r).toEqual({ ok: true, info: "kgHostUnlinked" });
    expect(hostCalls).toEqual([`update:67:${JSON.stringify({ kepwiseOrgId: "" })}`]);
  });

  it("сначала гасит доступ фирмы (подключение, точки, флаг, ключ), потом рвёт связь, room_id — последним", async () => {
    await unlinkOrgRoom("org-wrong");
    const steps = ops
      .filter((o) => o.op !== "select")
      .map((o) => `${o.table}:${o.op}${o.payload && typeof o.payload === "object" ? `:${Object.keys(o.payload as object).join(",")}` : ""}`);
    const at = (s: string) => steps.findIndex((x) => x.startsWith(s));
    expect(at("telematics_connections:update")).toBeGreaterThanOrEqual(0);
    expect(at("vehicle_positions:clear")).toBeGreaterThanOrEqual(0);
    expect(at("organization_secrets:delete")).toBeGreaterThanOrEqual(0);
    expect(at("kepgeo:updateRoom")).toBeGreaterThan(at("organization_secrets:delete"));
    expect(at("kepgeo:updateRoom")).toBeGreaterThan(at("telematics_connections:update"));
    const roomIdCleared = ops.findIndex((o) => o.table === "organizations" && o.op === "update" && (o.payload as { kepgeo_room_id?: unknown }).kepgeo_room_id === null);
    const roomAttr = ops.findIndex((o) => o.table === "kepgeo");
    expect(roomIdCleared).toBeGreaterThan(roomAttr);
    // Флаг платформы снят: раздел KEPgeo у ошибочной фирмы закрывается.
    expect(ops.some((o) => o.table === "organizations" && o.op === "update" && (o.payload as { kepgeo_enabled?: unknown }).kepgeo_enabled === false)).toBe(true);
    // Журнал платформы — отдельной строкой.
    expect(ops.some((o) => o.table === "platform_access_log" && o.op === "insert" && (o.payload as { action: string }).action === "kepgeo_room_unlink")).toBe(true);
  });

  it("комнату, которая уже указывает на другую фирму, в KEPgeo не трогает — чистит только свою сторону", async () => {
    rooms = [{ id: 67, kepwiseOrgId: "org-pilot" }];
    const r = await unlinkOrgRoom("org-wrong");
    expect(r.ok).toBe(true);
    expect(hostCalls).toEqual([]);
    expect(ops.some((o) => o.table === "organizations" && o.op === "update" && (o.payload as { kepgeo_room_id?: unknown }).kepgeo_room_id === null)).toBe(true);
  });

  it("U2: привязка переименовала комнату — «Отвязать» возвращает прежнее имя тем же PUT", async () => {
    rooms = [{ id: 67, kepwiseOrgId: "org-wrong", name: "Falsche GmbH" }];
    logRow = { reason: `room 67 · was ${JSON.stringify("GLS Pilot «Nord»")}` };
    const r = await unlinkOrgRoom("org-wrong");
    expect(r).toEqual({ ok: true, info: "kgHostUnlinkedNameRestored" });
    expect(hostCalls).toEqual([`update:67:${JSON.stringify({ kepwiseOrgId: "", name: "GLS Pilot «Nord»" })}`]);
  });

  it("U2: комнату после привязки переименовали руками — имя не трогаем", async () => {
    rooms = [{ id: 67, kepwiseOrgId: "org-wrong", name: "Handname" }];
    logRow = { reason: `room 67 · was ${JSON.stringify("GLS Pilot")}` };
    const r = await unlinkOrgRoom("org-wrong");
    expect(r).toEqual({ ok: true, info: "kgHostUnlinked" });
    expect(hostCalls).toEqual([`update:67:${JSON.stringify({ kepwiseOrgId: "" })}`]);
  });

  it("фирма без комнаты — отказ словами, ничего не гасит", async () => {
    orgRow = { ...orgRow, kepgeo_room_id: null };
    rooms = [];
    const r = await unlinkOrgRoom("org-wrong");
    expect(r).toEqual({ ok: false, error: "kgHostNoRoom" });
    expect(ops.filter((o) => o.op !== "select")).toEqual([]);
  });
});
