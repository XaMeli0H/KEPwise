// «Подключить» и «Включить» KEPgeo (аудит 27.09, H1): `enableLocally` писал в
// `telematics_connections` `positions_status: null` и `positions_message: null`,
// а колонки 179 — `text not null default ''`. Upsert падал на not-null, и ни
// одна фирма не подключалась — уже ПОСЛЕ того, как комната и ключ были созданы.
// Сторож держит два обещания:
//  1. сброс статуса синка — пустыми строками, а не null (фальшивая база ниже
//     отказывает на null так же, как Postgres);
//  2. подключение идемпотентно после частичного сбоя: комната и ключ уже есть,
//     флаг не встал — повторное «Подключить» доделывает, не создавая вторую
//     комнату и не выпуская второй ключ.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Op = { table: string; op: string; payload?: Record<string, unknown>; filters: [string, unknown][] };
const ops: Op[] = [];
const hostCalls: string[] = [];
let orgRow: { id: string; name: string; parent_id: string | null; kepgeo_enabled: boolean; kepgeo_room_id: number | null };
let rooms: { id: number; name?: string; kepwiseOrgId: string | null; disabled: boolean; keys: { id: number }[] }[];
let secret: string | null;
/** Сбой базы на следующем upsert подключения — «частичный сбой» первой попытки. */
let failNextConnUpsert = false;

/** Колонки 179 `positions_status/positions_message` — `text not null`. */
const NOT_NULL_TEXT = ["positions_status", "positions_message"];

function fakeDb() {
  return {
    from(table: string) {
      const op: Op = { table, op: "select", filters: [] };
      let one = false;
      let error: { message: string; code?: string } | null = null;
      const write = (kind: string, payload: Record<string, unknown>) => {
        op.op = kind;
        op.payload = payload;
        ops.push(op);
        if (table === "telematics_connections" && kind === "upsert") {
          const bad = NOT_NULL_TEXT.find((c) => c in payload && payload[c] === null);
          if (bad) error = { message: `null value in column "${bad}" violates not-null constraint`, code: "23502" };
          else if (failNextConnUpsert) {
            failNextConnUpsert = false;
            error = { message: "connection reset" };
          }
        }
        if (!error && table === "organizations" && kind === "update") Object.assign(orgRow, payload);
        if (!error && table === "organization_secrets" && kind === "upsert") secret = payload.value as string;
        return builder;
      };
      const builder = {
        select: () => {
          if (!ops.includes(op)) ops.push(op);
          return builder;
        },
        insert: (payload: Record<string, unknown>) => write("insert", payload),
        update: (payload: Record<string, unknown>) => write("update", payload),
        upsert: (payload: Record<string, unknown>) => write("upsert", payload),
        delete: () => { op.op = "delete"; ops.push(op); return builder; },
        eq: (col: string, v: unknown) => { op.filters.push([col, v]); return builder; },
        maybeSingle: () => { one = true; return builder; },
        single: () => { one = true; return builder; },
        then: (resolve: (r: { data: unknown; error: unknown }) => unknown) =>
          resolve({ data: one ? (table === "organizations" ? { ...orgRow } : null) : [], error }),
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
  getOrgSecret: async () => secret,
  invalidateOrgSecretCache: () => {},
}));
vi.mock("@/lib/telematics/positions-sync", () => ({ clearCompanyPositions: async () => {} }));
vi.mock("@/lib/telematics/kepgeo-host", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/telematics/kepgeo-host")>();
  const room = (r: (typeof rooms)[number]) => ({
    name: "Firma", contact: null, deviceLimit: 10, userLimit: 3, expiresAt: null, canBlock: null,
    lastSeen: null, createdAt: null, devices: 0, users: 0, ...r,
  });
  return {
    ...real,
    resolveHostBaseUrl: () => "http://localhost:8090",
    kepgeoHost: async () => ({
      listRooms: async () => rooms.map(room),
      createRoom: async (input: { name: string; kepwiseOrgId: string }) => {
        hostCalls.push("createRoom");
        // Как Telematic: комната заводится под именем фирмы (28.09 — имя комнаты = имя фирмы).
        const r = { id: 70 + rooms.length, name: input.name, kepwiseOrgId: input.kepwiseOrgId, disabled: false, keys: [] };
        rooms.push(r);
        return room(r);
      },
      updateRoom: async (id: number, patch: { kepwiseOrgId?: string | null; name?: string }) => {
        hostCalls.push(`updateRoom:${id}`);
        const r = rooms.find((x) => x.id === id)!;
        if (patch.kepwiseOrgId !== undefined) r.kepwiseOrgId = patch.kepwiseOrgId || null;
        if (patch.name !== undefined) r.name = patch.name;
        return room(r);
      },
      issueKey: async (roomId: number) => {
        hostCalls.push(`issueKey:${roomId}`);
        return { id: 900, key: "kg_live_new" };
      },
      revokeKey: async (roomId: number, keyId: number) => { hostCalls.push(`revokeKey:${roomId}:${keyId}`); },
      enableRoom: async (id: number) => {
        hostCalls.push(`enableRoom:${id}`);
        rooms.find((x) => x.id === id)!.disabled = false;
      },
    }),
  };
});

const { connectOrgKepgeo, setRoomEnabled } = await import("./platform-kepgeo");

const connUpserts = () => ops.filter((o) => o.table === "telematics_connections" && o.op === "upsert");

beforeEach(() => {
  ops.length = 0;
  hostCalls.length = 0;
  failNextConnUpsert = false;
  orgRow = { id: "org-1", name: "Firma GmbH", parent_id: null, kepgeo_enabled: false, kepgeo_room_id: null };
  rooms = [];
  secret = null;
});

describe("enableLocally — сброс статуса синка", () => {
  it("«Подключить» новой фирме: комната, ключ, подключение со статусом '' и флаг", async () => {
    const r = await connectOrgKepgeo("org-1");
    expect(r).toEqual({ ok: true, info: "kgHostRoomCreated" });
    const [up] = connUpserts();
    expect(up.payload).toMatchObject({ provider: "kepgeo", enabled: true, positions_status: "", positions_message: "", positions_error_at: null });
    expect(orgRow.kepgeo_enabled).toBe(true);
  });

  it("«Включить» после паузы: статус сброшен пустыми строками, не null", async () => {
    orgRow = { ...orgRow, kepgeo_room_id: 67 };
    rooms = [{ id: 67, kepwiseOrgId: "org-1", disabled: true, keys: [{ id: 5 }] }];
    secret = JSON.stringify({ apiKey: "kg_live_old" });
    const r = await setRoomEnabled("org-1", true);
    expect(r).toEqual({ ok: true, info: "kgHostConnected" });
    for (const up of connUpserts()) {
      expect(up.payload?.positions_status).toBe("");
      expect(up.payload?.positions_message).toBe("");
    }
    expect(hostCalls).toEqual(["enableRoom:67"]);
    expect(orgRow.kepgeo_enabled).toBe(true);
  });
});

describe("connectOrgKepgeo — повтор после частичного сбоя", () => {
  it("комната и ключ уже созданы, подключение не записалось → второе нажатие доделывает без дублей", async () => {
    failNextConnUpsert = true;
    const first = await connectOrgKepgeo("org-1");
    expect(first.ok).toBe(false);
    // Комната и ключ остались — это и есть «частичный сбой».
    expect(hostCalls).toEqual(["createRoom", "issueKey:70"]);
    expect(orgRow.kepgeo_room_id).toBe(70);
    expect(secret).toContain("kg_live_new");
    expect(orgRow.kepgeo_enabled).toBe(false);

    hostCalls.length = 0;
    const second = await connectOrgKepgeo("org-1");
    expect(second).toEqual({ ok: true, info: "kgHostConnected" });
    // Ни второй комнаты, ни второго ключа, ни отзыва действующего.
    expect(hostCalls).toEqual([]);
    expect(rooms).toHaveLength(1);
    expect(orgRow.kepgeo_enabled).toBe(true);
  });

  it("«Включить» после частичного сбоя тоже доделывает", async () => {
    failNextConnUpsert = true;
    await connectOrgKepgeo("org-1");
    const r = await setRoomEnabled("org-1", true);
    expect(r).toEqual({ ok: true, info: "kgHostConnected" });
    expect(orgRow.kepgeo_enabled).toBe(true);
  });
});

describe("никто не пишет null в статус синка точек", () => {
  it("в коде нет `positions_status: null` / `positions_message: null`", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".test.ts")) {
          if (/positions_(status|message)\s*:\s*null/.test(readFileSync(p, "utf8"))) hits.push(p);
        }
      }
    };
    walk(join(process.cwd(), "src"));
    walk(join(process.cwd(), "scripts"));
    expect(hits).toEqual([]);
  });
});
