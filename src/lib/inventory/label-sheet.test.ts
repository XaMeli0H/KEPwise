import { describe, expect, it } from "vitest";
import { LABEL_FORMATS, labelFormat, labelLayout, labelsPerPage } from "./label-sheet";

const MM = 72 / 25.4;
const A4_W = 210 * MM;
const A4_H = 297 * MM;

describe("labelLayout", () => {
  it("70×37: 3×8 = 24 на лист", () => {
    expect(labelsPerPage("70x37")).toBe(24);
    expect(LABEL_FORMATS["70x37"]).toMatchObject({ cols: 3, rows: 8 });
  });

  it("48,5×25,4: 4×11 = 44 на лист", () => {
    expect(labelsPerPage("48x25")).toBe(44);
    expect(LABEL_FORMATS["48x25"]).toMatchObject({ cols: 4, rows: 11 });
  });

  it("начатый лист: старт 22 → три наклейки на первом листе, потом полные листы", () => {
    const l = labelLayout("70x37", 30, 22);
    expect(l).toHaveLength(30);
    expect(l.slice(0, 3).map((p) => p.page)).toEqual([0, 0, 0]);
    expect(l[3].page).toBe(1);
    expect(l[26].page).toBe(1); // 3 + 24 = 27 наклеек на первых двух листах
    expect(l[27].page).toBe(2);
    expect(l[29].page).toBe(2);
  });

  it("позиция 22 — первая колонка последнего ряда; 23 и 24 правее", () => {
    const f = labelFormat("70x37");
    const l = labelLayout("70x37", 4, 22);
    expect(l[0].x).toBeCloseTo(l[3].x, 6); // первая колонка и там, и там
    expect(l[1].x).toBeCloseTo(l[0].x + f.width, 6);
    expect(l[2].x).toBeCloseTo(l[0].x + 2 * f.width, 6);
    expect(l[0].y).toBeCloseTo(l[3].y + 7 * f.height, 6); // последний ряд ниже первого на 7 рядов
  });

  it("порядок — слева направо, сверху вниз", () => {
    const l = labelLayout("70x37", 24, 1);
    expect(l[0].y).toBe(l[1].y);
    expect(l[3].y).toBeGreaterThan(l[0].y);
    expect(l[3].x).toBe(l[0].x);
  });

  it("сетка по центру листа: поля слева и справа поровну, сверху и снизу поровну", () => {
    for (const key of ["70x37", "48x25"] as const) {
      const f = labelFormat(key);
      const l = labelLayout(key, labelsPerPage(key), 1);
      const left = Math.min(...l.map((p) => p.x));
      const right = A4_W - Math.max(...l.map((p) => p.x + f.width));
      const top = Math.min(...l.map((p) => p.y));
      const bottom = A4_H - Math.max(...l.map((p) => p.y + f.height));
      expect(left).toBeCloseTo(right, 6);
      expect(top).toBeCloseTo(bottom, 6);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
    }
  });

  it("размеры в пунктах: 70×37 мм", () => {
    const f = labelFormat("70x37");
    expect(f.width).toBeCloseTo(70 * MM, 6);
    expect(f.height).toBeCloseTo(37 * MM, 6);
  });

  it("плохой старт (0, больше листа, дробь, NaN) считается как 1", () => {
    const base = labelLayout("70x37", 3, 1);
    for (const bad of [0, -4, 25, 2.5, Number.NaN]) {
      expect(labelLayout("70x37", 3, bad)).toEqual(base);
    }
  });

  it("ноль наклеек — пустой список; отрицательное и дробь тоже", () => {
    expect(labelLayout("70x37", 0, 1)).toEqual([]);
    expect(labelLayout("70x37", -3, 1)).toEqual([]);
    expect(labelLayout("70x37", 2.9, 1)).toHaveLength(2);
  });

  it("полный лист из 24 с первой позиции не переходит на второй", () => {
    const l = labelLayout("70x37", 24, 1);
    expect(new Set(l.map((p) => p.page))).toEqual(new Set([0]));
    expect(labelLayout("70x37", 25, 1)[24].page).toBe(1);
  });
});
