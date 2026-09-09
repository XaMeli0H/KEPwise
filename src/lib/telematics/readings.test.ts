import { describe, expect, it } from "vitest";
import {
  fuelBurned,
  fuelIsReliable,
  fuelLiters,
  fuelPercent,
  isFresh,
  odometerKm,
  readingAge,
  FRESH_HOURS,
} from "./readings";

describe("перевод топлива", () => {
  it("проценты в литры по объёму бака", () => {
    expect(fuelLiters({ fuelPercent: 50 }, 80)).toBe(40);
    expect(fuelLiters({ fuelPercent: 12.5 }, 80)).toBe(10);
  });

  it("литры от трекера важнее пересчёта из процентов", () => {
    // Пересчёт — оценка; измеренные литры точнее и сравнимы с чеком.
    expect(fuelLiters({ fuelPercent: 50, fuelLiters: 37 }, 80)).toBe(37);
  });

  it("без объёма бака проценты в литры не переводятся", () => {
    // Баки у машин разные — выдумывать средний нельзя.
    expect(fuelLiters({ fuelPercent: 50 }, null)).toBeNull();
    expect(fuelLiters({ fuelPercent: 50 }, 0)).toBeNull();
  });

  it("нечего переводить — ничего и не возвращаем", () => {
    expect(fuelLiters({}, 80)).toBeNull();
  });

  it("литры в проценты по объёму бака", () => {
    expect(fuelPercent({ fuelLiters: 40 }, 80)).toBe(50);
    expect(fuelPercent({ fuelPercent: 61 }, 80)).toBe(61);
  });

  it("бак не может быть переполнен больше чем на сотню", () => {
    // Датчик врёт или бак меняли: показываем сотню, а не 137 %.
    expect(fuelPercent({ fuelLiters: 110 }, 80)).toBe(100);
  });

  it("пустой бак — это ноль, а не «нет данных»", () => {
    expect(fuelLiters({ fuelPercent: 0 }, 80)).toBe(0);
    expect(fuelPercent({ fuelLiters: 0 }, 80)).toBe(0);
  });
});

describe("свежесть показания", () => {
  const now = Date.parse("2026-09-09T12:00:00Z");

  it("считает возраст в часах", () => {
    expect(readingAge("2026-09-09T10:00:00Z", now)).toBe(2);
    expect(readingAge("2026-09-09T12:00:00Z", now)).toBe(0);
  });

  it("свежее — то, что моложе порога", () => {
    expect(isFresh("2026-09-09T11:00:00Z", now)).toBe(true);
    expect(isFresh("2026-09-07T12:00:00Z", now)).toBe(false);
  });

  it("ровно на границе считается свежим", () => {
    const edge = new Date(now - FRESH_HOURS * 3600_000).toISOString();
    expect(isFresh(edge, now)).toBe(true);
  });

  it("время из будущего не считаем свежим вслепую", () => {
    // Часы на трекере сбились — доверять такому показанию нельзя.
    expect(isFresh("2026-09-10T12:00:00Z", now)).toBe(false);
  });

  it("нет времени — нет свежести", () => {
    expect(isFresh(null, now)).toBe(false);
    expect(readingAge(null, now)).toBeNull();
    expect(isFresh("не дата", now)).toBe(false);
  });
});

describe("надёжность показания топлива", () => {
  it("на стоящей машине показанию можно верить", () => {
    expect(fuelIsReliable({ fuelPercent: 60, speedKmh: 0 })).toBe(true);
    expect(fuelIsReliable({ fuelPercent: 60, moving: false })).toBe(true);
  });

  it("на ходу — нельзя: топливо плещется", () => {
    // Поплавковый датчик на ходу врёт до четверти бака.
    expect(fuelIsReliable({ fuelPercent: 60, speedKmh: 47 })).toBe(false);
    expect(fuelIsReliable({ fuelPercent: 60, moving: true })).toBe(false);
  });

  it("медленное движение — тоже движение", () => {
    expect(fuelIsReliable({ fuelPercent: 60, speedKmh: 6 })).toBe(false);
  });

  it("неизвестно, ехала ли машина — считаем ненадёжным", () => {
    // Молча подставить цифру, за которую нельзя поручиться, хуже пустого поля.
    expect(fuelIsReliable({ fuelPercent: 60 })).toBe(false);
  });

  it("нет топлива — нечего и оценивать", () => {
    expect(fuelIsReliable({ speedKmh: 0 })).toBe(false);
  });
});

describe("пробег из показания трекера", () => {
  it("метры переводятся в километры", () => {
    expect(odometerKm({ odometerRaw: 187_430, odometerUnit: "m" })).toBe(187);
  });

  it("километры берутся как есть", () => {
    // Устройство может слать одометр машины сразу в километрах.
    expect(odometerKm({ odometerRaw: 187_430, odometerUnit: "km" })).toBe(187430);
  });

  it("без единицы измерения гадать не берёмся", () => {
    expect(odometerKm({ odometerRaw: 187_430 })).toBeNull();
  });

  it("нет значения — нет пробега", () => {
    expect(odometerKm({})).toBeNull();
  });
});

describe("расход по счётчику блока управления", () => {
  it("разница двух показаний — это израсходованное", () => {
    // Счётчик считает по форсункам, а не по уровню в баке: ни плескание,
    // ни форма бака на него не влияют.
    expect(fuelBurned(12_340.5, 12_400.1)).toBe(59.6);
  });

  it("счётчик не двигался — расхода нет", () => {
    expect(fuelBurned(12_340, 12_340)).toBe(0);
  });

  it("счётчик обнулился — не считаем отрицательный расход", () => {
    // Замена блока управления или прошивки: разница вышла бы минусовой и
    // испортила бы весь период. Честнее сказать «не знаем».
    expect(fuelBurned(12_340, 15)).toBeNull();
  });

  it("нет одного из показаний — нет и расхода", () => {
    expect(fuelBurned(null, 12_400)).toBeNull();
    expect(fuelBurned(12_340, null)).toBeNull();
    expect(fuelBurned(undefined, undefined)).toBeNull();
  });

  it("считает с точностью до десятых литра — как отдаёт шина", () => {
    expect(fuelBurned(100.05, 100.15)).toBe(0.1);
  });
});
