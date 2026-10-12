// Данные шины CAN (184): проверка объекта `can` из /v1/positions KEPgeo.
// Число вне физического смысла — «не знаем», а не показание: его перепишут в
// акт передачи машины.
import { describe, expect, it } from "vitest";
import { parseCan } from "./can";

const VIN = "WMA03VUY4M9012676";

describe("parseCan", () => {
  it("берёт годные поля как есть", () => {
    const c = parseCan({
      fuelLiters: 43.1, fuelPercent: 62, odometerKm: 184235, odometerSource: "can", rpm: 1450,
      fuelUsedLiters: 873.4, fuelRateLph: 12.4, engineHours: 100.5, coolantC: 89.2, engineLoadPct: 38,
      adbluePercent: 55, adblueLiters: 12.3, canSpeedKmh: 47, acceleratorPct: 21, vin: VIN, doors: 0,
      securityFlags: "0x0000000000000005",
    });
    expect(c).toMatchObject({ fuelLiters: 43.1, rpm: 1450, vin: VIN, doors: 0, securityFlags: "0x0000000000000005", odometerSource: "can" });
    expect(Object.keys(c!)).toHaveLength(17);
  });

  it("шина молчит → null", () => {
    expect(parseCan(null)).toBeNull();
    expect(parseCan({})).toBeNull();
    expect(parseCan([1, 2])).toBeNull();
    expect(parseCan("x")).toBeNull();
  });

  it("отбрасывает числа вне смысла, строки и незнакомые ключи", () => {
    expect(parseCan({ fuelPercent: 128, coolantC: -3276.8, rpm: -1, fuelLiters: "43", secret: 1, acceleratorPct: NaN })).toBeNull();
  });

  it("ноль — честное значение (пустой бак, заглушённый двигатель)", () => {
    expect(parseCan({ rpm: 0, fuelLiters: 0 })).toEqual({ rpm: 0, fuelLiters: 0 });
  });

  it("VIN — 17 знаков без I/O/Q, иначе отбрасывается", () => {
    expect(parseCan({ vin: "WMA03VUY4M901267" })).toBeNull();
    expect(parseCan({ vin: "WMA03VUY4M90126O7" })).toBeNull();
    expect(parseCan({ vin: ` ${VIN.toLowerCase()} ` })).toEqual({ vin: VIN });
  });

  it("источник пробега — только при пробеге и только can|counted", () => {
    expect(parseCan({ odometerKm: 2841, odometerSource: "counted" })).toEqual({ odometerKm: 2841, odometerSource: "counted" });
    expect(parseCan({ odometerKm: 5, odometerSource: "что-то" })).toEqual({ odometerKm: 5, odometerSource: "can" });
    expect(parseCan({ odometerSource: "can" })).toBeNull();
  });

  it("двери — только целая маска, флаги — только hex", () => {
    expect(parseCan({ doors: 1.5 })).toBeNull();
    expect(parseCan({ securityFlags: "zz" })).toBeNull();
    expect(parseCan({ securityFlags: "0xAB" })).toEqual({ securityFlags: "0xab" });
  });

  it("расчётные литры — отдельным полем, а не под видом измеренных", () => {
    // KEPgeo считает их по проценту и объёму бака из паспорта (docs/v1-api.md).
    expect(parseCan({ fuelPercent: 60, fuelLitersEstimated: 43 })).toEqual({ fuelPercent: 60, fuelLitersEstimated: 43 });
    expect(parseCan({ fuelPercent: 60, fuelLitersEstimated: -1 })).toEqual({ fuelPercent: 60 });
    expect(parseCan({ fuelPercent: 60, fuelLitersEstimated: "43" })).toEqual({ fuelPercent: 60 });
  });
});
