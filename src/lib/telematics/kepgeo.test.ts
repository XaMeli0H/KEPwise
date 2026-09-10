// Драйвер KEPgeo: чтение машин и показаний по служебному ключу.
//
// KEPgeo отдаёт собственный контракт, а не сырой Traccar, и это принципиально:
// единица стоит в имени поля. Раньше драйвер разбирал ответ Traccar сам и
// ошибался дважды — читал `odometer` (пробег с установки трекера, а не с
// приборов) и `fuelLiters` (поля, которого Traccar не заводит вовсе). Здесь
// проверяется, что мы читаем именно новый контракт и не гадаем про единицы.

import { afterEach, describe, expect, it, vi } from "vitest";

import { createKepgeoDriver } from "./kepgeo";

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
    const путь = url.replace("https://api.kepgeo.de", "");
    const тело =
      ответы[путь] ??
      (путь.startsWith("/v1/vehicles") ? МАШИНЫ : путь.startsWith("/v1/readings") ? ПОКАЗАНИЯ : {});
    return { ok: true, status: 200, json: async () => тело } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  const driver = createKepgeoDriver(
    { baseUrl: "https://api.kepgeo.de" },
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
    const driver = createKepgeoDriver({ baseUrl: "https://api.kepgeo.de" }, {});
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
