import { describe, expect, it } from "vitest";
import {
  PTOUCH_MODELS,
  PTOUCH_MODEL_KEYS,
  TAPE_WIDTHS,
  smallQrModule,
  isPtouchModel,
  isTapeMm,
  qrModuleDots,
  tapeProblem,
} from "./ptouch-models";

describe("каталог P-touch", () => {
  it("PT-P750W: цифры из Raster Reference", () => {
    const m = PTOUCH_MODELS["PT-P750W"];
    expect(m.tapes[24]).toEqual({ printDots: 128, offsetDots: 21 });
    expect(m.tapes[9]).toEqual({ printDots: 50, offsetDots: 7 });
    expect(m.dpi).toBe(180);
    expect(m.minFeedMm).toBe(24.5);
    expect(m.airprint).toBe(true);
  });

  it("PT-P950NW: 360 dpi и лента 36 мм", () => {
    const m = PTOUCH_MODELS["PT-P950NW"];
    expect(m.tapes[36]).toEqual({ printDots: 454, offsetDots: 29 });
    expect(m.dpi).toBe(360);
    expect(m.minFeedMm).toBe(27);
  });

  it("P710BT и P910BT — без AirPrint", () => {
    expect(PTOUCH_MODELS["PT-P710BT"].airprint).toBe(false);
    expect(PTOUCH_MODELS["PT-P910BT"].airprint).toBe(false);
  });

  it("с телефона через приложение Brother печатают все, кроме PT-P900 (только USB)", () => {
    for (const key of PTOUCH_MODEL_KEYS) expect(PTOUCH_MODELS[key].phoneApp).toBe(key !== "PT-P900");
  });

  it("у моделей 180 dpi нет ленты 36 мм, у всех 360 dpi она есть", () => {
    for (const key of PTOUCH_MODEL_KEYS) {
      const m = PTOUCH_MODELS[key];
      expect(m.key).toBe(key);
      expect(m.tapes[36] !== undefined).toBe(m.dpi === 360);
    }
  });

  it("isPtouchModel / isTapeMm", () => {
    expect(isPtouchModel("PT-P750W")).toBe(true);
    expect(isPtouchModel("PT-X")).toBe(false);
    expect(isPtouchModel(24)).toBe(false);
    expect(isTapeMm(3.5)).toBe(true);
    expect(isTapeMm(24)).toBe(true);
    expect(isTapeMm(10)).toBe(false);
    expect(isTapeMm("24")).toBe(false);
    expect(TAPE_WIDTHS).toEqual([3.5, 6, 9, 12, 18, 24, 36]);
  });
});

describe("qrModuleDots", () => {
  it("PT-P750W (180 dpi)", () => {
    expect(qrModuleDots("PT-P750W", 24)).toBe(5);
    expect(qrModuleDots("PT-P750W", 18)).toBe(4);
    expect(qrModuleDots("PT-P750W", 12)).toBe(2);
    expect(qrModuleDots("PT-P750W", 9)).toBe(2);
    expect(qrModuleDots("PT-P750W", 6)).toBeNull();
    expect(qrModuleDots("PT-P750W", 3.5)).toBeNull();
  });

  it("PT-P950NW (360 dpi)", () => {
    expect(qrModuleDots("PT-P950NW", 24)).toBe(12);
    expect(qrModuleDots("PT-P950NW", 12)).toBe(6);
    expect(qrModuleDots("PT-P950NW", 9)).toBe(4);
    expect(qrModuleDots("PT-P950NW", 6)).toBeNull();
    // Потолок QR — 25 мм: 14·25·25,4/360 ≤ 25.
    expect(qrModuleDots("PT-P950NW", 36)).toBe(14);
  });

  it("ленты, которой нет у модели, нет и QR", () => {
    expect(qrModuleDots("PT-P750W", 36)).toBeNull();
  });
});

describe("tapeProblem", () => {
  it("годится — null", () => {
    expect(tapeProblem("PT-P750W", 24)).toBeNull();
  });
  it("лента, которой нет у модели", () => {
    expect(tapeProblem("PT-P750W", 36)).toBe("invLblErrTape");
    expect(tapeProblem("PT-P750W", 10)).toBe("invLblErrTape");
  });
  it("лента есть, но QR не помещается", () => {
    expect(tapeProblem("PT-P750W", 6)).toBe("invLblErrTapeNoQr");
  });
  it("неизвестная модель", () => {
    expect(tapeProblem("PT-X", 24)).toBe("invLblErrModel");
  });
});

describe("smallQrModule (подсказка про мелкий QR, отзыв владельца 07.10)", () => {
  it("P750W 12 мм — модуль 2 точки ≈ 0,28 мм, на 24 мм — 0,71 мм", () => {
    const s = smallQrModule("PT-P750W", 12);
    expect(s?.dots).toBe(2);
    expect(s?.moduleMm).toBeCloseTo(0.282, 3);
    expect(s?.wideMm).toBeCloseTo(0.706, 3);
    expect(smallQrModule("PT-P750W", 9)?.dots).toBe(2);
  });
  it("P750W 18 и 24 мм — подсказки нет", () => {
    expect(smallQrModule("PT-P750W", 18)).toBeNull();
    expect(smallQrModule("PT-P750W", 24)).toBeNull();
  });
  it("360 dpi: 12 мм (6 точек ≈ 0,42 мм) — без подсказки, 9 мм (4 точки ≈ 0,28 мм) — с ней", () => {
    expect(smallQrModule("PT-P950NW", 12)).toBeNull();
    const s = smallQrModule("PT-P950NW", 9);
    expect(s?.dots).toBe(4);
    expect(s?.moduleMm).toBeCloseTo(0.282, 3);
    expect(s?.wideMm).toBeCloseTo(0.847, 3);
  });
  it("лента без QR и неизвестная модель — null", () => {
    expect(smallQrModule("PT-P750W", 6)).toBeNull();
    expect(smallQrModule("PT-X", 12)).toBeNull();
  });
});
