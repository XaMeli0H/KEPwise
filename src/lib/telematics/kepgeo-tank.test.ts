// Объём бака: один ввод в карточке машины, в KEPgeo он приезжает сам
// (спек 2026-10-12-tank-liters-to-kepgeo). Здесь — границы против опечаток и
// план сверки: что слать, что забирать назад, чего не трогать.
import { describe, expect, it } from "vitest";
import type { KepgeoCall } from "./kepgeo";
import { parseTankRemote, planTankPushes, runTankSync, sendableTank, tankMax, tankRefusal } from "./kepgeo-tank";

describe("tankRefusal — границы против опечаток", () => {
  it("пустое поле — не ошибка: объём можно не знать", () => {
    expect(tankRefusal(null, "N1")).toBeNull();
    expect(tankRefusal(undefined, "N1")).toBeNull();
  });
  it("потерянный ноль не проходит: «7» вместо «70»", () => {
    expect(tankRefusal(7, "N1")).toBe("tankRangeLight");
    expect(tankRefusal(19, "N3")).toBe("tankRangeHeavy");
  });
  it("лишний ноль у фургона и легковой не проходит: «700» вместо «70»", () => {
    expect(tankMax("N1")).toBe(200);
    expect(tankMax("M1")).toBe(200);
    expect(tankRefusal(700, "N1")).toBe("tankRangeLight");
    expect(tankRefusal(200, "N1")).toBeNull();
  });
  it("у грузовика бак может быть большим, но не бесконечным", () => {
    expect(tankMax("N2")).toBe(2000);
    expect(tankMax("other")).toBe(2000);
    expect(tankRefusal(700, "N3")).toBeNull();
    expect(tankRefusal(2001, "N3")).toBe("tankRangeHeavy");
  });
  it("дробное и нечисловое — отказ: в базе объём целый", () => {
    expect(tankRefusal(70.5, "N1")).toBe("tankRangeLight");
    expect(tankRefusal(Number.NaN, "N1")).toBe("tankRangeLight");
  });
  it("края диапазона проходят", () => {
    expect(tankRefusal(20, "N1")).toBeNull();
    expect(tankRefusal(2000, "N3")).toBeNull();
  });
});

describe("sendableTank — что KEPgeo вообще примет", () => {
  it("число в его границах уходит как есть", () => {
    expect(sendableTank(71)).toBe(71);
  });
  it("старое значение из импорта вне границ не шлём — KEPgeo отклонял бы его каждую ночь", () => {
    expect(sendableTank(4)).toBeNull();
    expect(sendableTank(2500)).toBeNull();
    expect(sendableTank(null)).toBeNull();
  });
});

describe("parseTankRemote — что KEPgeo знает сейчас", () => {
  it("объём из паспорта и чьё это число", () => {
    const body = { vehicles: [
      { id: "veh_1", plate: "B-KEP 1", tankLiters: 71, tankLitersFrom: "link" },
      { id: "veh_2", plate: "B-KEP 2", tankLiters: 93, tankLitersFrom: "manual" },
      { id: "veh_3", plate: "B-KEP 3" },
    ] };
    expect(parseTankRemote(body)).toEqual([
      { id: "veh_1", tankLiters: 71, from: "link" },
      { id: "veh_2", tankLiters: 93, from: "manual" },
      { id: "veh_3", tankLiters: null, from: null },
    ]);
  });
  it("выведенный из показаний объём — не паспорт: для сверки его нет", () => {
    const body = { vehicles: [{ id: "veh_1", tankLiters: 75, tankLitersDerived: true }] };
    expect(parseTankRemote(body)).toEqual([{ id: "veh_1", tankLiters: null, from: null }]);
  });
  it("мусор вместо ответа — пустой список, а не исключение", () => {
    expect(parseTankRemote(null)).toEqual([]);
    expect(parseTankRemote({ vehicles: "нет" })).toEqual([]);
    expect(parseTankRemote({ vehicles: [{ plate: "без номера машины" }, null] })).toEqual([]);
  });
});

describe("planTankPushes — сверка: KEPwise хозяин числа у сшитых машин", () => {
  const stitch = [{ vehicleId: "v1", externalId: "veh_1" }];
  const diesel = (tankLiters: number | null) => [{ vehicleId: "v1", tankLiters, fuelType: "diesel" }];

  it("у нас объём есть, в KEPgeo пусто — шлём", () => {
    expect(planTankPushes(diesel(71), stitch, [{ id: "veh_1", tankLiters: null, from: null }])).toEqual([
      { vehicleId: "v1", externalId: "veh_1", tankLiters: 71 },
    ]);
  });
  it("в KEPgeo другое число — наше главнее", () => {
    expect(planTankPushes(diesel(71), stitch, [{ id: "veh_1", tankLiters: 93, from: "link" }])).toEqual([
      { vehicleId: "v1", externalId: "veh_1", tankLiters: 71 },
    ]);
  });
  it("то же число уже прислано нами — второй раз не шлём", () => {
    expect(planTankPushes(diesel(71), stitch, [{ id: "veh_1", tankLiters: 71, from: "link" }])).toEqual([]);
  });
  it("то же число вписано в KEPgeo руками — шлём, чтобы поле там заперлось под наше", () => {
    expect(planTankPushes(diesel(71), stitch, [{ id: "veh_1", tankLiters: 71, from: "manual" }])).toEqual([
      { vehicleId: "v1", externalId: "veh_1", tankLiters: 71 },
    ]);
  });
  it("у нас стёрли — забираем из KEPgeo то, что сами прислали", () => {
    expect(planTankPushes(diesel(null), stitch, [{ id: "veh_1", tankLiters: 71, from: "link" }])).toEqual([
      { vehicleId: "v1", externalId: "veh_1", tankLiters: null },
    ]);
  });
  it("у нас пусто, а в KEPgeo вписано руками — не наше, не трогаем", () => {
    expect(planTankPushes(diesel(null), stitch, [{ id: "veh_1", tankLiters: 71, from: "manual" }])).toEqual([]);
    expect(planTankPushes(diesel(null), stitch, [{ id: "veh_1", tankLiters: null, from: null }])).toEqual([]);
  });
  it("электромобиль: бака нет — присланное раньше забираем, нового не шлём", () => {
    const ev = [{ vehicleId: "v1", tankLiters: 71, fuelType: "electric" }];
    expect(planTankPushes(ev, stitch, [{ id: "veh_1", tankLiters: null, from: null }])).toEqual([]);
    expect(planTankPushes(ev, stitch, [{ id: "veh_1", tankLiters: 71, from: "link" }])).toEqual([
      { vehicleId: "v1", externalId: "veh_1", tankLiters: null },
    ]);
  });
  it("число вне границ KEPgeo не шлём и чужого из-за него не стираем", () => {
    expect(planTankPushes(diesel(4), stitch, [{ id: "veh_1", tankLiters: 93, from: "manual" }])).toEqual([]);
  });
  it("несшитая машина и трекер без нашей машины — мимо", () => {
    expect(planTankPushes(diesel(71), [], [{ id: "veh_1", tankLiters: null, from: null }])).toEqual([]);
    expect(planTankPushes(diesel(71), [{ vehicleId: "v9", externalId: "veh_1" }], [{ id: "veh_1", tankLiters: null, from: null }])).toEqual([]);
    expect(planTankPushes(diesel(71), stitch, [])).toEqual([]);
  });
});

describe("runTankSync — сверка с живым KEPgeo", () => {
  const stitch = [
    { vehicleId: "v1", externalId: "veh_1" },
    { vehicleId: "v2", externalId: "veh_2" },
  ];
  const local = [
    { vehicleId: "v1", tankLiters: 71, fuelType: "diesel" },
    { vehicleId: "v2", tankLiters: 93, fuelType: "diesel" },
  ];
  /** Двойник `/v1`: список машин и ответы на правку по номеру машины. */
  function fakeCall(vehicles: unknown[], put: Record<string, number | "throw"> = {}) {
    const sent: { path: string; body: unknown }[] = [];
    const call: KepgeoCall = async (method, path, body) => {
      if (method === "GET") return { status: 200, body: { vehicles } };
      sent.push({ path, body });
      const answer = put[path.split("/").pop() ?? ""] ?? 200;
      if (answer === "throw") throw new Error("KEPgeo: keine Antwort (Timeout)");
      return { status: answer, body: answer === 409 ? { reason: "bad-passport" } : {} };
    };
    return { call, sent };
  }

  it("шлёт только расхождения и считает дошедшее", async () => {
    const { call, sent } = fakeCall([
      { id: "veh_1", tankLiters: 71, tankLitersFrom: "link" },
      { id: "veh_2" },
    ]);
    expect(await runTankSync({ local, stitch, call })).toEqual({ pushed: 1, refused: 0, failed: 0 });
    expect(sent).toEqual([{ path: "/v1/vehicles/veh_2", body: { tankLiters: 93 } }]);
  });

  it("стёртое у нас уходит явным null — «заберите объём назад»", async () => {
    const { call, sent } = fakeCall([{ id: "veh_1", tankLiters: 71, tankLitersFrom: "link" }]);
    const result = await runTankSync({ local: [{ vehicleId: "v1", tankLiters: null, fuelType: "diesel" }], stitch, call });
    expect(result).toEqual({ pushed: 1, refused: 0, failed: 0 });
    expect(sent).toEqual([{ path: "/v1/vehicles/veh_1", body: { tankLiters: null } }]);
  });

  it("одна машина из формы — остальной парк не трогаем", async () => {
    const { call, sent } = fakeCall([{ id: "veh_1" }, { id: "veh_2" }]);
    expect(await runTankSync({ local, stitch, call, onlyVehicleId: "v2" })).toEqual({ pushed: 1, refused: 0, failed: 0 });
    expect(sent.map((s) => s.path)).toEqual(["/v1/vehicles/veh_2"]);
  });

  it("отказ KEPgeo и обрыв связи считаются отдельно и не роняют остальных", async () => {
    const { call, sent } = fakeCall([{ id: "veh_1" }, { id: "veh_2" }], { veh_1: 409, veh_2: "throw" });
    expect(await runTankSync({ local, stitch, call })).toEqual({ pushed: 0, refused: 1, failed: 1 });
    expect(sent).toHaveLength(2);
  });

  it("список машин не отдали — это ошибка сверки, а не «нечего слать»", async () => {
    const call: KepgeoCall = async () => ({ status: 503, body: null });
    await expect(runTankSync({ local, stitch, call })).rejects.toThrow();
  });

  it("номер машины в адресе экранируется", async () => {
    const { call, sent } = fakeCall([{ id: "veh 1/x" }]);
    await runTankSync({ local: [local[0]], stitch: [{ vehicleId: "v1", externalId: "veh 1/x" }], call });
    expect(sent[0].path).toBe("/v1/vehicles/veh%201%2Fx");
  });
});
