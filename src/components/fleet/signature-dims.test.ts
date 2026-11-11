import { describe, expect, it } from "vitest";
import { CONTROLS_H, dimsChanged, fullscreenDims } from "./signature-dims";

describe("fullscreenDims — поле полноэкранной подписи", () => {
  it("телефон вертикально: блок повёрнут, поле вдоль длинной стороны", () => {
    expect(fullscreenDims(390, 844)).toEqual({ portrait: true, L: 820, S: 390 - CONTROLS_H - 36 });
  });
  it("планшет вертикально: без поворота, поле во всю ширину с пропорциями листа", () => {
    const d = fullscreenDims(1032, 1376);
    expect(d.portrait).toBe(false);
    expect(d.L).toBe(1008);
    expect(d.S).toBe(Math.round(1008 * 0.62));
    expect(fullscreenDims(744, 1133).portrait).toBe(false);
  });
  it("планшет и компьютер горизонтально: поле на всю высоту под кнопками, как раньше", () => {
    expect(fullscreenDims(1920, 1080)).toEqual({ portrait: false, L: 1896, S: 1080 - CONTROLS_H - 36 });
    expect(fullscreenDims(1376, 1032).portrait).toBe(false);
  });
  it("телефон в приложении: блок короче на строку состояния и полоску «Домой» — крестик не под батареей", () => {
    const d = fullscreenDims(402, 874, { top: 62, bottom: 34 });
    expect(d.portrait).toBe(true);
    expect(d.L).toBe(874 - 62 - 34 - 24);
    // по центру безопасной зоны блок начинается ниже строки состояния
    expect(62 + (874 - 62 - 34 - d.L) / 2).toBeGreaterThanOrEqual(62);
  });
  it("узкое окно на планшете (Slide Over) — как телефон", () => {
    expect(fullscreenDims(375, 1000).portrait).toBe(true);
  });
});

describe("dimsChanged — когда перестраивать поле", () => {
  it("поворот планшета — да", () => {
    expect(dimsChanged(fullscreenDims(1032, 1376), fullscreenDims(1376, 1032))).toBe(true);
  });
  it("панель браузера съела 30 px — нет", () => {
    expect(dimsChanged(fullscreenDims(390, 844), fullscreenDims(390, 814))).toBe(false);
  });
});
