// Хост-клиент `/h1`: дверь (ключ, X-Actor, таймаут), разбор отказов в ключи
// словаря и память «когда KEPgeo отвечал в последний раз».
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  KepgeoHostError,
  actorHeader,
  createKepgeoHost,
  hostErrorParts,
  hostLastOkAt,
  reasonToCode,
  resetHostMemory,
  resolveHostBaseUrl,
} from "./kepgeo-host";

const ACTOR = { userId: "8d2f-user", email: "владелец@kepwise.de" };

function стенд(answer: (path: string, init: RequestInit) => { status: number; body?: unknown } | Error) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = answer(url.replace("https://geo-api.kepwise.de", ""), init);
    if (r instanceof Error) throw r;
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      text: async () => (r.body === undefined ? "" : JSON.stringify(r.body)),
    } as unknown as Response;
  }) as unknown as typeof fetch;
  const host = createKepgeoHost({
    key: "host-key",
    actor: ACTOR,
    baseUrl: "https://geo-api.kepwise.de",
    fetchImpl,
    now: () => new Date("2026-09-26T03:15:00Z"),
  });
  return { host, calls };
}

afterEach(() => resetHostMemory());

describe("X-Actor", () => {
  it("только ASCII: кириллица в почте выпадает, id остаётся", () => {
    expect(actorHeader(ACTOR)).toBe("8d2f-user|@kepwise.de");
    expect(actorHeader({ userId: "u1", email: "a@b.de" })).toBe("u1|a@b.de");
  });

  it("идёт на записи и не идёт на чтении", async () => {
    const { host, calls } = стенд(() => ({ status: 200, body: [] }));
    await host.listRooms();
    await host.disableRoom(5);
    const h = (i: number) => calls[i].init.headers as Record<string, string>;
    expect(h(0)["x-actor"]).toBeUndefined();
    expect(h(1)["x-actor"]).toBe("8d2f-user|@kepwise.de");
    expect(h(1).authorization).toBe("Bearer host-key");
    expect(calls[1].url).toBe("https://geo-api.kepwise.de/h1/rooms/5/disable");
  });
});

describe("адрес", () => {
  it("пусто — geo-api.kepwise.de; чужой домен — отказ до запроса", () => {
    expect(resolveHostBaseUrl("")).toBe("https://geo-api.kepwise.de");
    expect(resolveHostBaseUrl("https://geo-api.kepwise.de/")).toBe("https://geo-api.kepwise.de");
    expect(() => resolveHostBaseUrl("https://attacker.example")).toThrow(KepgeoHostError);
  });

  it("без ключа не ходит вовсе", async () => {
    const fetchImpl = vi.fn();
    const host = createKepgeoHost({ key: "  ", actor: ACTOR, fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(host.passport()).rejects.toMatchObject({ code: "kgHostNoKey" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("отказы → ключи словаря", () => {
  it("409 reason — известные причины получают свой ключ, неизвестная — общий с сырой причиной", async () => {
    expect(reasonToCode("relay")).toBe("kgHostRelayUp");
    expect(reasonToCode("Device_Limit")).toBe("kgHostDeviceLimitHit");
    expect(reasonToCode("plate")).toBe("kgHostPlateRequired");
    expect(reasonToCode("exists")).toBe("kgHostImeiExists");
    expect(reasonToCode("assigned")).toBe("kgHostNotInStock");
    expect(reasonToCode("something-new")).toBe("kgHostRefused");
    expect(reasonToCode(undefined)).toBe("kgHostRefused");

    const { host } = стенд(() => ({ status: 409, body: { reason: "moon-phase" } }));
    const e = await host.assignDevice(3, { roomId: 1, plate: "B-KW 1" }).catch((x) => x);
    expect(e).toBeInstanceOf(KepgeoHostError);
    expect(hostErrorParts(e)).toEqual({ error: "kgHostRefused", reason: "moon-phase" });
  });

  it("статусы: 401 ключ, 404 нет, 429 часто, 504 не подтверждено, 502 сервер", async () => {
    for (const [status, code] of [
      [401, "kgHostUnauthorized"],
      [404, "kgHostNotFound"],
      [429, "kgHostRateLimit"],
      [504, "kgHostUnconfirmed"],
      [502, "kgHostServerError"],
      [400, "kgHostBadInput"],
    ] as const) {
      const { host } = стенд(() => ({ status }));
      await expect(host.passport()).rejects.toMatchObject({ code, status });
    }
  });

  it("сеть и таймаут — «нет связи»", async () => {
    const { host } = стенд(() => Object.assign(new Error("timeout"), { name: "TimeoutError" }));
    await expect(host.listDevices()).rejects.toMatchObject({ code: "kgHostNoLink" });
  });

  it("чужая ошибка → общий код, текст в reason", () => {
    expect(hostErrorParts(new Error("boom"))).toEqual({ error: "error", reason: "boom" });
  });
});

describe("память процесса", () => {
  it("помнит последний удачный ответ и не двигает его на отказе", async () => {
    expect(hostLastOkAt()).toBeNull();
    const { host } = стенд((path) => (path === "/h1/passport" ? { status: 200, body: { version: "1.2" } } : { status: 502 }));
    const p = await host.passport();
    expect(p.version).toBe("1.2");
    expect(hostLastOkAt()).toBe("2026-09-26T03:15:00.000Z");
    await host.listRooms().catch(() => {});
    expect(hostLastOkAt()).toBe("2026-09-26T03:15:00.000Z");
  });
});

describe("разбор ответов", () => {
  it("комнаты и устройства: числа и строки как есть, мусор выпадает", async () => {
    const { host } = стенд((path) => {
      if (path === "/h1/rooms")
        return {
          status: 200,
          body: [
            { id: 67, name: "KEP Pilot", kepwiseOrgId: "org-1", disabled: false, deviceLimit: 10, keys: [{ id: 3, name: "k" }, { name: "без id" }] },
            { name: "без id" },
          ],
        };
      if (path === "/h1/devices")
        return { status: 200, body: { devices: [{ id: 1, imei: 356307040000002, roomId: 67, relay: true }] } };
      if (path.startsWith("/h1/journal"))
        return { status: 200, body: { entries: [{ ts: "2026-09-25T10:00:00Z", actor: "kepwise:u|a@b", action: "assign", details: { imei: "1" } }] } };
      return { status: 200, body: [] };
    });
    const rooms = await host.listRooms();
    expect(rooms).toHaveLength(1);
    expect(rooms[0].keys).toEqual([{ id: 3, name: "k", createdAt: null, lastUsedAt: null }]);
    const devices = await host.listDevices();
    expect(devices[0]).toMatchObject({ id: 1, imei: "356307040000002", roomId: 67, relay: true, plate: null });
    const journal = await host.journal({ since: "2026-08-27T00:00:00Z" });
    expect(journal[0]).toMatchObject({ at: "2026-09-25T10:00:00Z", action: "assign", imei: "1" });
  });

  it("выпуск ключа: без секрета в ответе — «непонятный ответ», а не пустой ключ в базе", async () => {
    const { host, calls } = стенд(() => ({ status: 200, body: { id: 9 } }));
    await expect(host.issueKey(67, "kepwise")).rejects.toMatchObject({ code: "kgHostBadAnswer" });
    expect(calls[0].init.body).toBe(JSON.stringify({ name: "kepwise" }));
  });
});
