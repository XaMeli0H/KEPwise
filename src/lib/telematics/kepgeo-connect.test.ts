// Порядок «Подключить» и «Ротировать ключ» (спек 2026-09-26 § 7, решение 11):
// без комнаты-дубля и без отозванного единственного ключа.
import { describe, expect, it, vi } from "vitest";
import {
  assertLinkedBothWays,
  connectRoom,
  ownRoomOrThrow,
  parseRenamedFrom,
  restoreNameOnUnlink,
  roomLogReason,
  roomNamePatch,
  rotateKey,
  type ConnectHost,
  type ConnectStore,
} from "./kepgeo-connect";
import { KepgeoHostError, type HostRoom } from "./kepgeo-host";

const room = (over: Partial<HostRoom> = {}): HostRoom => ({
  id: 67,
  name: "GLS Pilot",
  contact: null,
  kepwiseOrgId: "org-1",
  deviceLimit: 10,
  userLimit: 3,
  expiresAt: null,
  disabled: false,
  canBlock: null,
  lastSeen: null,
  createdAt: null,
  devices: 0,
  users: 0,
  keys: [],
  ...over,
});

function хост(rooms: HostRoom[]) {
  const log: string[] = [];
  const host: ConnectHost = {
    listRooms: vi.fn(async () => rooms),
    createRoom: vi.fn(async (input) => {
      log.push(`create:${input.kepwiseOrgId}`);
      return room({ id: 90, name: input.name, kepwiseOrgId: input.kepwiseOrgId });
    }),
    updateRoom: vi.fn(async (id, patch) => {
      log.push(`update:${id}:${patch.kepwiseOrgId}`);
      return room({ id, kepwiseOrgId: patch.kepwiseOrgId ?? null });
    }),
    issueKey: vi.fn(async (id) => {
      log.push(`issue:${id}`);
      return { id: "k-new", key: "secret-new" };
    }),
    revokeKey: vi.fn(async (id, keyId) => {
      log.push(`revoke:${id}:${keyId}`);
    }),
  };
  return { host, log };
}

function склад(over: Partial<ConnectStore> = {}, log: string[] = []): ConnectStore {
  return {
    roomId: null,
    hasKey: false,
    saveRoomId: vi.fn(async (id) => {
      log.push(`saveRoom:${id}`);
    }),
    saveKey: vi.fn(async () => {
      log.push("saveKey");
    }),
    ...over,
  };
}

const org = { id: "org-1", name: "GLS Pilot", deviceLimit: 10, userLimit: 3 };

describe("connectRoom", () => {
  it("комнаты нет: создать → записать room_id → выпустить ключ → записать секрет", async () => {
    const { host, log } = хост([]);
    const store = склад({}, log);
    const r = await connectRoom(host, store, org);
    expect(r).toMatchObject({ roomCreated: true, keyIssued: true });
    expect(r.room.id).toBe(90);
    expect(log).toEqual(["create:org-1", "saveRoom:90", "issue:90", "saveKey"]);
  });

  it("комната по kepwiseOrgId уже есть и ключ лежит — ничего не создаём и не выпускаем", async () => {
    const { host, log } = хост([room()]);
    const store = склад({ roomId: 67, hasKey: true }, log);
    const r = await connectRoom(host, store, org);
    expect(r).toMatchObject({ roomCreated: false, keyIssued: false, room: { id: 67 } });
    expect(log).toEqual([]);
  });

  it("комната есть, но ключа в секрете нет — выпускаем ключ, комнату не дублируем", async () => {
    const { host, log } = хост([room()]);
    const store = склад({ roomId: null, hasKey: false }, log);
    const r = await connectRoom(host, store, org);
    expect(r).toMatchObject({ roomCreated: false, keyIssued: true });
    expect(log).toEqual(["saveRoom:67", "issue:67", "saveKey"]);
  });

  it("комната пилота без kepwiseOrgId найдена по сохранённому id — дописываем связку", async () => {
    const { host, log } = хост([room({ kepwiseOrgId: null })]);
    const store = склад({ roomId: 67, hasKey: true }, log);
    await connectRoom(host, store, org);
    expect(log).toEqual(["update:67:org-1"]);
  });

  it("сохранённая комната принадлежит другой фирме — отказ, ничего не пишем", async () => {
    const { host, log } = хост([room({ kepwiseOrgId: "org-2" })]);
    const store = склад({ roomId: 67 }, log);
    await expect(connectRoom(host, store, org)).rejects.toMatchObject({ code: "kgHostOrgTaken" });
    expect(log).toEqual([]);
  });

  // /qa 26.09, U1: ключ `/v1` — только комнате, связанной с фирмой в обе стороны.
  it("у фирмы записана одна комната, а на неё указывает другая — отказ, ключа нет, ничего не пишем", async () => {
    const { host, log } = хост([room({ id: 67, kepwiseOrgId: "org-2" }), room({ id: 80, kepwiseOrgId: "org-1" })]);
    const store = склад({ roomId: 67, hasKey: false }, log);
    await expect(connectRoom(host, store, org)).rejects.toMatchObject({ code: "kgHostRoomMismatch" });
    expect(log).toEqual([]);
  });

  it("устаревший room_id (комнаты больше нет) — не расхождение: берём комнату по атрибуту", async () => {
    const { host, log } = хост([room({ id: 80, kepwiseOrgId: "org-1" })]);
    const store = склад({ roomId: 55, hasKey: false }, log);
    const r = await connectRoom(host, store, org);
    expect(r.room.id).toBe(80);
    expect(log).toEqual(["saveRoom:80", "issue:80", "saveKey"]);
  });

  it("правка атрибута не прижилась (KEPgeo вернул комнату без фирмы) — ключ не выпускаем", async () => {
    const { host, log } = хост([room({ kepwiseOrgId: null })]);
    (host.updateRoom as ReturnType<typeof vi.fn>).mockImplementation(async (id: number) => room({ id, kepwiseOrgId: null }));
    const store = склад({ roomId: 67, hasKey: false }, log);
    await expect(connectRoom(host, store, org)).rejects.toMatchObject({ code: "kgHostRoomMismatch" });
    expect(log.filter((l) => l.startsWith("issue"))).toEqual([]);
  });

  it("секрет не записался — только что выпущенный ключ отзывается, ошибка записи наружу", async () => {
    const { host, log } = хост([]);
    const store = склад({ saveKey: vi.fn(async () => { throw new Error("db down"); }) }, log);
    await expect(connectRoom(host, store, org)).rejects.toThrow("db down");
    expect(log).toEqual(["create:org-1", "saveRoom:90", "issue:90", "revoke:90:k-new"]);
  });

  it("отказ отзыва не прячет исходную ошибку", async () => {
    const { host, log } = хост([]);
    (host.revokeKey as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      throw new KepgeoHostError("kgHostNoLink");
    });
    const store = склад({ saveKey: vi.fn(async () => { throw new Error("db down"); }) }, log);
    await expect(connectRoom(host, store, org)).rejects.toThrow("db down");
  });
});

describe("rotateKey", () => {
  it("новый выпущен и записан — потом отзываются старые, новый не трогаем", async () => {
    const { host, log } = хост([]);
    const store = склад({}, log);
    const r = await rotateKey(host, store, { id: 67, keys: [{ id: "k-old", name: null, createdAt: null, lastUsedAt: null }, { id: "k-new", name: null, createdAt: null, lastUsedAt: null }] });
    expect(r).toEqual({ newKeyId: "k-new", revoked: 1, revokeFailed: 0 });
    expect(log).toEqual(["issue:67", "saveKey", "revoke:67:k-old"]);
  });

  it("секрет не записался — старый ключ остаётся, новый отозван", async () => {
    const { host, log } = хост([]);
    const store = склад({ saveKey: vi.fn(async () => { throw new Error("db down"); }) }, log);
    await expect(rotateKey(host, store, { id: 67, keys: [{ id: "k-old", name: null, createdAt: null, lastUsedAt: null }] })).rejects.toThrow("db down");
    expect(log).toEqual(["issue:67", "revoke:67:k-new"]);
  });

  it("старый не отозвался — считаем и говорим, но новый ключ уже работает", async () => {
    const { host } = хост([]);
    (host.revokeKey as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      throw new KepgeoHostError("kgHostServerError", 502);
    });
    const r = await rotateKey(host, склад(), { id: 67, keys: [{ id: "k-old", name: null, createdAt: null, lastUsedAt: null }] });
    expect(r).toEqual({ newKeyId: "k-new", revoked: 0, revokeFailed: 1 });
  });
});

describe("ownRoomOrThrow / assertLinkedBothWays — защита ключа (U1)", () => {
  it("комната по записанному id с атрибутом чужой фирмы — отказ «занята»", () => {
    expect(() => ownRoomOrThrow([room({ kepwiseOrgId: "org-2" })], "org-1", 67)).toThrow(expect.objectContaining({ code: "kgHostOrgTaken" }));
  });
  it("нет ни комнаты, ни записи — null (создавать можно)", () => {
    expect(ownRoomOrThrow([room({ kepwiseOrgId: "org-2" })], "org-1", null)).toBeNull();
  });
  it("обе стороны совпадают — проходит; любая расходится — отказ", () => {
    expect(() => assertLinkedBothWays({ id: 67, kepwiseOrgId: "org-1" }, "org-1", 67)).not.toThrow();
    expect(() => assertLinkedBothWays({ id: 67, kepwiseOrgId: null }, "org-1", 67)).toThrow(expect.objectContaining({ code: "kgHostRoomMismatch" }));
    expect(() => assertLinkedBothWays({ id: 67, kepwiseOrgId: "org-1" }, "org-1", 80)).toThrow(expect.objectContaining({ code: "kgHostRoomMismatch" }));
    expect(() => assertLinkedBothWays({ id: 67, kepwiseOrgId: "org-1" }, "org-1", null)).toThrow(expect.objectContaining({ code: "kgHostRoomMismatch" }));
  });
});

// Решение владельца 28.09: имя комнаты = имя фирмы, к которой она подключена.
describe("имя комнаты = имя фирмы", () => {
  it("roomNamePatch: совпадает (с точностью до пробелов) — ничего; пустое имя фирмы комнату не затирает", () => {
    expect(roomNamePatch(room({ name: "GLS Pilot" }), " GLS Pilot ")).toBeNull();
    expect(roomNamePatch(room({ name: "Test 5" }), "GLS Pilot")).toBe("GLS Pilot");
    expect(roomNamePatch(room({ name: "Test 5" }), "   ")).toBeNull();
  });

  it("подключение к комнате с чужим именем переименовывает её одним PUT вместе со связкой", async () => {
    const { host } = хост([room({ name: "Kunde #5", kepwiseOrgId: null })]);
    const store = склад({ roomId: 67, hasKey: true });
    await connectRoom(host, store, org);
    expect(host.updateRoom).toHaveBeenCalledTimes(1);
    expect(host.updateRoom).toHaveBeenCalledWith(67, { kepwiseOrgId: "org-1", name: "GLS Pilot" });
  });

  it("связка есть, имя расходится — только имя", async () => {
    const { host } = хост([room({ name: "old" })]);
    (host.updateRoom as ReturnType<typeof vi.fn>).mockImplementation(async (id: number, patch: { name?: string }) => room({ id, name: patch.name ?? "old" }));
    await connectRoom(host, склад({ roomId: 67, hasKey: true }), org);
    expect(host.updateRoom).toHaveBeenCalledWith(67, { name: "GLS Pilot" });
  });

  it("новая комната создаётся сразу с именем фирмы", async () => {
    const { host } = хост([]);
    await connectRoom(host, склад(), org);
    expect(host.createRoom).toHaveBeenCalledWith(expect.objectContaining({ name: "GLS Pilot" }));
  });

  it("platform-kepgeo: привязка и кнопка ставят имя фирмы через updateRoom", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/lib/actions/platform-kepgeo.ts", "utf8");
    const link = src.slice(src.indexOf("export async function linkOrgRoom"), src.indexOf("async function dropOrgKepgeoKey"));
    expect(link).toMatch(/roomNamePatch\(room, org\.name\)/);
    const sync = src.slice(src.indexOf("export async function syncOrgRoomName"));
    expect(sync).toMatch(/ownRoomOrThrow\(/);
    expect(sync).toMatch(/host\.updateRoom\(room\.id, \{ name \}\)/);
  });
});

describe("U2 (/qa 28.09): прежнее имя комнаты в журнале и возврат при отвязке", () => {
  it("имя с кавычками и «ёлочками» читается обратно из строки журнала", () => {
    const reason = roomLogReason(67, ", key issued", 'GLS "Nord" «Pilot»');
    expect(reason.startsWith("room 67, key issued")).toBe(true);
    expect(parseRenamedFrom(reason)).toBe('GLS "Nord" «Pilot»');
  });
  it("без переименования пометки нет; старые строки журнала — null", () => {
    expect(parseRenamedFrom(roomLogReason(67, "", null))).toBeNull();
    expect(parseRenamedFrom("room 67, key issued")).toBeNull();
    expect(parseRenamedFrom(null)).toBeNull();
  });
  it("возвращаем имя, только если комната всё ещё зовётся именем фирмы", () => {
    expect(restoreNameOnUnlink(room({ name: "Falsche GmbH" }), "Falsche GmbH", "GLS Pilot")).toBe("GLS Pilot");
    expect(restoreNameOnUnlink(room({ name: "Handname" }), "Falsche GmbH", "GLS Pilot")).toBeNull();
    expect(restoreNameOnUnlink(room({ name: "Falsche GmbH" }), "Falsche GmbH", "  ")).toBeNull();
    expect(restoreNameOnUnlink(room({ name: "Falsche GmbH" }), "Falsche GmbH", null)).toBeNull();
  });
  it("«Подключить» переименовывает комнату пилота и сообщает прежнее имя", async () => {
    const host: ConnectHost = {
      listRooms: vi.fn(async () => [room({ name: "Test 5", kepwiseOrgId: "org-1" })]),
      createRoom: vi.fn(),
      updateRoom: vi.fn(async (id, patch) => room({ id, ...patch, kepwiseOrgId: "org-1" })),
      issueKey: vi.fn(async () => ({ id: 1, key: "kg_live_x" })),
      revokeKey: vi.fn(),
    } as unknown as ConnectHost;
    const store: ConnectStore = { roomId: 67, hasKey: true, saveRoomId: vi.fn(), saveKey: vi.fn() } as unknown as ConnectStore;
    const r = await connectRoom(host, store, { id: "org-1", name: "GLS Pilot", contact: null, deviceLimit: 10, userLimit: 3 });
    expect(r.renamedFrom).toBe("Test 5");
  });
});
