// Драйвер KEPgeo: чтение машин и показаний по служебному ключу.
//
// KEPgeo отдаёт собственный контракт, а не сырой Traccar, и это принципиально:
// единица стоит в имени поля. Раньше драйвер разбирал ответ Traccar сам и
// ошибался дважды — читал `odometer` (пробег с установки трекера, а не с
// приборов) и `fuelLiters` (поля, которого Traccar не заводит вовсе). Здесь
// проверяется, что мы читаем именно новый контракт и не гадаем про единицы.

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  actorHeader,
  createKepgeoCommands,
  createKepgeoDriver,
  denyReason,
  denyReasonFromMessage,
  isLocalStandBase,
  KEPGEO_COMMAND_TIMEOUT_MS,
  KEPGEO_DENY_MARK,
  KepgeoApiError,
  percent,
} from "./kepgeo";

const МАШИНЫ = {
  vehicles: [
    {
      id: "veh_7",
      plate: "B-KEP 1014",
      name: "SIM-02",
      trackerId: "356307040000002",
      trackerModel: "FMC150",
      canReadFuel: true,
      tankLiters: 75,
      tankLitersDerived: true,
    },
  ],
  problems: [{ name: "Без номера", trackerId: "35630704000009", reason: "no-plate" }],
};

const ПОКАЗАНИЯ = {
  readings: [
    {
      vehicleId: "veh_7",
      fixTime: "2026-09-09T18:42:11+00:00",
      odometerMeters: 187075882,
      odometerSource: "dashboard",
      speedKmh: 50,
      ignition: true,
      moving: true,
      fuelPercent: 97,
      fuelLiters: 72.4,
      totalFuelUsedLiters: 14203.7,
    },
  ],
};

function стенд(ответы: Record<string, unknown> = {}) {
  const запросы: { url: string; headers: Record<string, string> }[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    запросы.push({
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    const путь = url.replace("https://geo-api.kepwise.de", "");
    const тело =
      ответы[путь] ??
      (путь.startsWith("/v1/vehicles") ? МАШИНЫ : путь.startsWith("/v1/readings") ? ПОКАЗАНИЯ : {});
    return { ok: true, status: 200, json: async () => тело } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  const driver = createKepgeoDriver(
    { baseUrl: "https://geo-api.kepwise.de" },
    { apiKey: "секретный-ключ" },
  );
  return { driver, запросы, fetchMock };
}

afterEach(() => vi.unstubAllGlobals());

describe("KEPgeo: дверь", () => {
  it("ходит с ключом в заголовке, а не с логином и куками", async () => {
    const { driver, запросы } = стенд();
    await driver.listVehicles();
    expect(запросы[0].headers.authorization ?? запросы[0].headers.Authorization).toBe(
      "Bearer секретный-ключ",
    );
    expect(запросы.some((з) => з.url.includes("/api/login"))).toBe(false);
  });

  it("без ключа не начинает работу вовсе", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const driver = createKepgeoDriver({ baseUrl: "https://geo-api.kepwise.de" }, {});
    await expect(driver.listVehicles()).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("KEPgeo: машины", () => {
  it("связывает машину по постоянному номеру, а не по номеру трекера", async () => {
    // Ради этого номер и заведён: замена сгоревшего трекера не должна
    // выглядеть как появление новой машины и обрывать историю пробега.
    const { driver } = стенд();
    const машины = await driver.listVehicles();
    expect(машины).toEqual([
      { externalId: "veh_7", name: "SIM-02", plate: "B-KEP 1014" },
    ]);
  });
});

describe("KEPgeo: показания", () => {
  it("берёт пробег в метрах, как названо в поле", async () => {
    const { driver } = стенд();
    const показания = await driver.getReadings!(["veh_7"]);
    const ч = показания.get("veh_7")!;
    expect(ч.odometerRaw).toBe(187075882);
    expect(ч.odometerUnit).toBe("m");
    expect(ч.odometerKm).toBe(187076);
  });

  it("пробег Traccar с установки трекера в журнал не идёт — только щиток", async () => {
    // Telematic отдаёт odometerMeters из obdOdometer, а без него — totalDistance
    // Traccar с odometerSource "traccar". Второе — путь с установки трекера, не
    // пробег машины: попади оно в журнал одометра, ТО и расход считались бы от
    // трёх тысяч километров вместо ста восьмидесяти семи тысяч.
    const строка = (src?: string) => ({
      vehicleId: "veh_7",
      fixTime: "2026-09-09T18:42:11+00:00",
      odometerMeters: 2841000,
      ...(src ? { odometerSource: src } : {}),
    });
    const { driver } = стенд({
      "/v1/readings?vehicle=veh_7": { readings: [строка("traccar")] },
      "/v1/readings?vehicle=veh_8": { readings: [{ ...строка("dashboard"), vehicleId: "veh_8" }] },
      "/v1/readings?vehicle=veh_9": { readings: [{ ...строка(), vehicleId: "veh_9" }] },
    });
    const traccar = (await driver.getReadings!(["veh_7"])).get("veh_7")!;
    expect(traccar.odometerRaw).toBeUndefined();
    expect(traccar.odometerKm).toBeUndefined();
    const щиток = (await driver.getReadings!(["veh_8"])).get("veh_8")!;
    expect(щиток.odometerKm).toBe(2841);
    const безИсточника = (await driver.getReadings!(["veh_9"])).get("veh_9")!;
    expect(безИсточника.odometerKm).toBe(2841);
  });

  it("не пересчитывает скорость: она уже в километрах", async () => {
    // Traccar отдаёт узлы, но KEPgeo переводит их у себя. Второй перевод
    // сделал бы из пятидесяти километров в час девяносто три.
    const { driver } = стенд();
    expect((await driver.getReadings!(["veh_7"])).get("veh_7")!.speedKmh).toBe(50);
  });

  it("читает литры, проценты и счётчик расхода", async () => {
    const { driver } = стенд();
    const ч = (await driver.getReadings!(["veh_7"])).get("veh_7")!;
    expect(ч.fuelLiters).toBe(72.4);
    expect(ч.fuelPercent).toBe(97);
    expect(ч.totalFuelUsedLiters).toBe(14203.7);
  });

  it("спрашивает только нужные машины", async () => {
    const { driver, запросы } = стенд();
    await driver.getReadings!(["veh_7"]);
    expect(запросы.some((з) => з.url.includes("vehicle=veh_7"))).toBe(true);
  });

  it("молчащая машина не превращается в нули", async () => {
    // В контракте нет поля — значит нет данных. Ноль означал бы пустой бак и
    // сброшенный одометр, а это записалось бы в акт передачи как факт.
    const { driver } = стенд({
      "/v1/readings?vehicle=veh_7": {
        readings: [{ vehicleId: "veh_7", fixTime: "2026-09-09T18:42:11+00:00" }],
      },
    });
    const ч = (await driver.getReadings!(["veh_7"])).get("veh_7")!;
    expect(ч.odometerRaw).toBeUndefined();
    expect(ч.fuelLiters).toBeUndefined();
    expect(ч.totalFuelUsedLiters).toBeUndefined();
    expect(ч.at).toBe("2026-09-09T18:42:11+00:00");
  });

  it("отдаёт пробеги в километрах отдельным вызовом", async () => {
    const { driver } = стенд();
    expect(await driver.getOdometers(["veh_7"])).toEqual(new Map([["veh_7", 187076]]));
  });
});

describe("KEPgeo: точки для карты", () => {
  const ТОЧКИ = {
    positions: [
      { vehicleId: "veh_7", plate: "B-KEP 1014", lat: 52.53, lon: 13.4, courseDeg: 271, speedKmh: 47, ignition: true, moving: true, fixTime: "2026-09-25T09:41:12Z" },
      // Стоит: провайдер не судит о движении — ключей нет вовсе.
      { vehicleId: "veh_8", plate: "B-KEP 1015", lat: 52.51, lon: 13.38, fixTime: "2026-09-25T07:02:00Z" },
      // Без номера сшить нечем, без координат нечего рисовать — обе отбрасываем.
      { vehicleId: "veh_9", lat: 52.5, lon: 13.3, fixTime: "2026-09-25T09:41:12Z" },
      { vehicleId: "veh_10", plate: "B-KEP 1016", fixTime: "2026-09-25T09:41:12Z" },
    ],
  };

  it("весь парк одним запросом, единицы — из имени поля, время замера — как пришло", async () => {
    const { driver, запросы } = стенд({ "/v1/positions": ТОЧКИ });
    const точки = await driver.getPositions!();
    expect(запросы.filter((з) => з.url.includes("/v1/positions"))).toHaveLength(1);
    expect(точки[0]).toEqual({
      externalId: "veh_7", plate: "B-KEP 1014", lat: 52.53, lon: 13.4, courseDeg: 271, speedKmh: 47, ignition: true, moving: true, at: "2026-09-25T09:41:12Z",
    });
  });

  it("«не знаем» остаётся undefined, а не false — иначе стоящая машина выглядела бы известной", async () => {
    const { driver } = стенд({ "/v1/positions": ТОЧКИ });
    const стоит = (await driver.getPositions!()).find((p) => p.externalId === "veh_8")!;
    expect(стоит.ignition).toBeUndefined();
    expect(стоит.moving).toBeUndefined();
    expect(стоит.speedKmh).toBeUndefined();
  });

  it("строки без номера или без координат не доезжают до карты", async () => {
    const { driver } = стенд({ "/v1/positions": ТОЧКИ });
    const ids = (await driver.getPositions!()).map((p) => p.externalId);
    expect(ids).toEqual(["veh_7", "veh_8"]);
  });

  it("машины вне связи отдаются с причиной — из того же ответа, без второго запроса", async () => {
    const { driver, запросы } = стенд({
      "/v1/vehicles": { vehicles: [{ id: "veh_1", plate: "B-KEP 1011" }], problems: [{ name: "SIM-09", trackerId: "3563", reason: "no-plate" }] },
    });
    await driver.listVehicles();
    const беды = await driver.listProblems!();
    expect(беды).toEqual([{ name: "SIM-09", reason: "no-plate" }]);
    expect(запросы.filter((з) => з.url.includes("/v1/vehicles"))).toHaveLength(1);
  });
});

describe("KEPgeo: данные шины CAN в точке (184)", () => {
  it("объект can проверяется: годное остаётся, мусор и незнакомые ключи — нет", async () => {
    const { driver } = стенд({
      "/v1/positions": {
        positions: [
          { vehicleId: "veh_3", plate: "B-KEP 1016", lat: 52.5, lon: 13.4, fixTime: "2026-09-26T06:40:29Z",
            can: { fuelLiters: 30.1, fuelPercent: 40, odometerKm: 184517, odometerSource: "can", fuelUsedLiters: 14232, rpm: -5, vin: "WMA03VUY4M9012676", extra: 1 } },
          { vehicleId: "veh_4", plate: "B-KEP 1017", lat: 52.5, lon: 13.4, fixTime: "2026-09-26T06:40:29Z", can: null },
        ],
      },
    });
    const [a, b] = await driver.getPositions!();
    expect(a.can).toEqual({ fuelLiters: 30.1, fuelPercent: 40, odometerKm: 184517, odometerSource: "can", fuelUsedLiters: 14232, vin: "WMA03VUY4M9012676" });
    expect(b.can).toBeUndefined();
  });
});

describe("KEPgeo: телеметрия в точке (183)", () => {
  const ТОЧКА = {
    positions: [
      {
        vehicleId: "veh_7", plate: "B-KEP 1014", lat: 52.53, lon: 13.4, fixTime: "2026-09-25T09:41:12Z",
        relay: true, powerV: 12.6, fuelPercent: 63.5, chargePercent: null, charging: null, online: false,
        lastUpdate: "2026-09-25T09:41:20Z", odometerKm: 187075, blockedByScheduleAt: "2026-09-24T20:00:00Z",
        // Чужие поля пробегом не считаются, даже если похожи на него.
        totalDistanceKm: 2840, odometerMeters: 2840000,
      },
      { vehicleId: "veh_8", plate: "B-KEP 1015", lat: 52.51, lon: 13.38, fixTime: "2026-09-25T07:02:00Z", fuelPercent: 340 },
    ],
  };

  it("реле, напряжение, топливо, связь, последний контакт, одометр и пометка графика — как названы", async () => {
    const { driver } = стенд({ "/v1/positions": ТОЧКА });
    const p = (await driver.getPositions!())[0];
    expect(p.relay).toBe(true);
    expect(p.powerV).toBe(12.6);
    expect(p.fuelPercent).toBe(63.5);
    expect(p.chargePercent).toBeUndefined();
    expect(p.charging).toBeUndefined();
    expect(p.online).toBe(false);
    expect(p.lastUpdate).toBe("2026-09-25T09:41:20Z");
    expect(p.odometerKm).toBe(187075);
    expect(p.blockedByScheduleAt).toBe("2026-09-24T20:00:00Z");
  });

  it("пробег — только odometerKm контракта (CAN): totalDistance и метры не подменяют его", async () => {
    const { driver } = стенд({ "/v1/positions": { positions: [{ ...ТОЧКА.positions[0], odometerKm: null }] } });
    expect((await driver.getPositions!())[0].odometerKm).toBeUndefined();
  });

  it("процент вне шкалы — «не знаем», не переполнение колонки", async () => {
    // У части устройств Traccar `fuel` — литры; 340 в numeric(5,1) уронило бы
    // upsert всей фирмы (сторож миграции 183).
    const { driver } = стенд({ "/v1/positions": ТОЧКА });
    expect((await driver.getPositions!())[1].fuelPercent).toBeUndefined();
    expect(percent(100)).toBe(100);
    expect(percent(0)).toBe(0);
    expect(percent(-1)).toBeUndefined();
    expect(percent("50")).toBeUndefined();
  });
});

describe("KEPgeo: отказы /v1 различимы", () => {
  it("401 — ключ, 403 disabled/expired — комната, 403 иное — чужая машина, 429 — пауза", () => {
    expect(denyReason(401, null)).toBe("key");
    expect(denyReason(403, "disabled")).toBe("disabled");
    expect(denyReason(403, "expired")).toBe("expired");
    expect(denyReason(403, null)).toBe("forbidden");
    expect(denyReason(429, null)).toBe("rate");
    expect(denyReason(500, null)).toBeNull();
    expect(denyReason(409, "moving")).toBeNull();
  });

  it("причина переживает запись в статус подключения через маркер в тексте", async () => {
    const fetchMock = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ reason: "expired" }) }) as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);
    const driver = createKepgeoDriver({ baseUrl: "https://geo-api.kepwise.de" }, { apiKey: "k" });
    let err: unknown;
    try {
      await driver.getPositions!();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(KepgeoApiError);
    expect((err as KepgeoApiError).deny).toBe("expired");
    expect((err as Error).message).toContain(KEPGEO_DENY_MARK.expired);
    expect(denyReasonFromMessage((err as Error).message)).toBe("expired");
    expect(denyReasonFromMessage("KEPgeo: /v1/positions 502")).toBeNull();
    expect(denyReasonFromMessage(null)).toBeNull();
  });
});

// Проверка безопасности 12.11: строку связи клиент мог править прямым запросом к API,
// и сервер слал ключ фирмы туда, куда указывал `config.baseUrl`. Адрес сверяется с
// белым списком на единственном пути, которым ключ покидает сервер, — перед fetch.
describe("KEPgeo: ключ фирмы уходит только на свой сервер", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["https://attacker.example", "http://geo-api.kepwise.de", "https://kepwise.de.attacker.example", "https://169.254.169.254"])(
    "чтение: на адрес %s запрос не уходит",
    async (baseUrl) => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const driver = createKepgeoDriver({ baseUrl }, { apiKey: "k" });
      await expect(driver.listVehicles()).rejects.toThrow("Adresse nicht erlaubt");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("команда: на чужой адрес запрос не уходит", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const cmd = createKepgeoCommands({ baseUrl: "https://attacker.example" }, { apiKey: "k" }, { userId: "u-1", email: "anna@firma.de" });
    await expect(cmd.blockVehicle("veh_7")).rejects.toThrow("Adresse nicht erlaubt");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("адрес локального стенда проходит только заданный явно и только петля", () => {
    expect(isLocalStandBase("http://127.0.0.1:8090", "http://127.0.0.1:8090/")).toBe(true);
    expect(isLocalStandBase("http://localhost:8090", "http://localhost:8090")).toBe(true);
    // Стенд не объявлен (так на Vercel) — петля закрыта. undefined берёт значение по
    // умолчанию из KEPGEO_LOCAL_BASE_URL, а на машине владельца она задана: очищаем на миг.
    vi.stubEnv("KEPGEO_LOCAL_BASE_URL", "");
    expect(isLocalStandBase("http://127.0.0.1:8090", undefined)).toBe(false);
    vi.unstubAllEnvs();
    expect(isLocalStandBase("http://127.0.0.1:8090", "")).toBe(false);
    // На объявленном стенде проходит и соседний порт петли: подставной провайдер съёмки
    // витрины (`scripts/showcase/mock-kepgeo.ts`) живёт рядом с локальным Telematic.
    expect(isLocalStandBase("http://127.0.0.1:4599", "http://127.0.0.1:8090")).toBe(true);
    // Но только петля: чужой адрес не проходит и на стенде.
    expect(isLocalStandBase("https://attacker.example", "http://127.0.0.1:8090")).toBe(false);
    expect(isLocalStandBase("http://169.254.169.254", "http://127.0.0.1:8090")).toBe(false);
    expect(isLocalStandBase("http://localhost.attacker.example", "http://127.0.0.1:8090")).toBe(false);
    expect(isLocalStandBase("http://127.0.0.1@attacker.example", "http://127.0.0.1:8090")).toBe(false);
    // Переменная, по ошибке выставленная на чужой адрес, ничего не открывает.
    expect(isLocalStandBase("https://attacker.example", "https://attacker.example")).toBe(false);
    expect(isLocalStandBase("http://127.0.0.1:8090", "https://attacker.example")).toBe(false);
    expect(isLocalStandBase("http://169.254.169.254", "http://169.254.169.254")).toBe(false);
  });

  it("свой адрес проходит как раньше", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ vehicles: [] }) }) as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);
    const driver = createKepgeoDriver({ baseUrl: "https://geo-api.kepwise.de" }, { apiKey: "k" });
    await expect(driver.listVehicles()).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("KEPgeo: команды", () => {
  function пульт(ответ: (url: string, init: RequestInit) => { status: number; body?: unknown }) {
    const запросы: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        запросы.push({ url, init });
        const r = ответ(url, init);
        return { ok: r.status < 400, status: r.status, json: async () => r.body ?? {} } as Response;
      }),
    );
    const cmd = createKepgeoCommands({ baseUrl: "https://geo-api.kepwise.de" }, { apiKey: "k" }, { userId: "u-1", email: "anna@firma.de" });
    return { cmd, запросы };
  }

  it("X-Actor: id и почта, только ASCII — нелатиница и разделитель вычищены", () => {
    expect(actorHeader("u-1", "anna@firma.de")).toBe("u-1|anna@firma.de");
    expect(actorHeader("u-1", "анна|x@firma.de")).toBe("u-1|x@firma.de");
    expect(actorHeader("u 1", "a b@c.de")).toBe("u1|ab@c.de");
  });

  it("команда идёт POST с ключом и X-Actor, ждёт до 45 с", async () => {
    const { cmd, запросы } = пульт(() => ({ status: 200, body: { relay: true, confirmedAt: "2026-09-25T10:00:05Z" } }));
    const r = await cmd.blockVehicle("veh_7");
    expect(r).toEqual({ outcome: "ok", relay: true, confirmedAt: "2026-09-25T10:00:05Z" });
    expect(запросы[0].url).toBe("https://geo-api.kepwise.de/v1/vehicles/veh_7/block");
    expect(запросы[0].init.method).toBe("POST");
    const h = запросы[0].init.headers as Record<string, string>;
    expect(h.authorization).toBe("Bearer k");
    expect(h["x-actor"]).toBe("u-1|anna@firma.de");
    expect(KEPGEO_COMMAND_TIMEOUT_MS).toBe(45_000);
  });

  it("409 — отказ с причиной, 202 — очередь, 504 — не подтверждено: значением, не исключением", async () => {
    expect(await пульт(() => ({ status: 409, body: { reason: "moving" } })).cmd.blockVehicle("v")).toEqual({ outcome: "refused", reason: "moving", retryAfterS: null });
    expect(await пульт(() => ({ status: 202, body: { queued: true } })).cmd.unblockVehicle("v")).toEqual({ outcome: "queued" });
    expect(await пульт(() => ({ status: 504, body: { queued: false } })).cmd.blockVehicle("v")).toEqual({ outcome: "unconfirmed" });
  });

  it("обновление: кулдаун с секундами до повтора", async () => {
    expect(await пульт(() => ({ status: 409, body: { reason: "cooldown", retryAfterS: 42 } })).cmd.refreshVehicle("v")).toEqual({ ok: false, reason: "cooldown", retryAfterS: 42 });
    expect(await пульт(() => ({ status: 200, body: { sentAt: "2026-09-25T10:00:00Z" } })).cmd.refreshVehicle("v")).toEqual({ ok: true, sentAt: "2026-09-25T10:00:00Z" });
  });

  it("401/403/429 у команды — исключение с причиной, как у чтения", async () => {
    await expect(пульт(() => ({ status: 403, body: { reason: "disabled" } })).cmd.blockVehicle("v")).rejects.toMatchObject({ deny: "disabled" });
    await expect(пульт(() => ({ status: 429 })).cmd.refreshVehicle("v")).rejects.toMatchObject({ deny: "rate" });
  });

  it("адреса — по списку точек, null там, где адреса нет; ETA — секунды или null при maps-off", async () => {
    const { cmd, запросы } = пульт((url) => (url.endsWith("/addresses") ? { status: 200, body: { addresses: ["Berliner Str. 1", null] } } : { status: 200, body: { seconds: 740 } }));
    expect(await cmd.addresses([{ lat: 52.5, lon: 13.4 }, { lat: 52.6, lon: 13.5 }])).toEqual(["Berliner Str. 1", null]);
    expect(JSON.parse(запросы[0].init.body as string)).toEqual({ points: [{ lat: 52.5, lon: 13.4 }, { lat: 52.6, lon: 13.5 }] });
    expect(await cmd.eta("veh_7", 52.5, 13.4)).toBe(740);
    expect(await пульт(() => ({ status: 409, body: { reason: "maps-off" } })).cmd.eta("v", 1, 1)).toBeNull();
  });

  it("ссылки клиенту: список, выпуск на часы, отзыв по ключу", async () => {
    const share = { key: "abc", url: "https://geo.kepwise.de/s/abc", expiresAt: "2026-09-25T11:00:00Z", by: "u-1|anna@firma.de" };
    const { cmd, запросы } = пульт((url, init) => (init.method === "DELETE" ? { status: 204 } : init.method === "POST" ? { status: 200, body: share } : { status: 200, body: [share] }));
    expect(await cmd.listShares("veh_7")).toEqual([share]);
    expect(await cmd.createShare("veh_7", 0.5)).toEqual(share);
    expect(JSON.parse(запросы[1].init.body as string)).toEqual({ hours: 0.5 });
    await cmd.deleteShare("abc");
    expect(запросы[2].url).toBe("https://geo-api.kepwise.de/v1/shares/abc");
    expect(запросы[2].init.method).toBe("DELETE");
  });
});
