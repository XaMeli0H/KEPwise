// Квадрат фото сотрудника совпадает с тем, что человек видел в превью
// (object-position X% Y%): кадрирование теперь делает браузер, не сервер.
import { describe, expect, it } from "vitest";
import { clampPct, squareCrop } from "./photo-crop";

describe("squareCrop", () => {
  it("горизонтальный кадр: сдвиг только по X", () => {
    expect(squareCrop(4000, 3000, 0, 50)).toEqual({ side: 3000, left: 0, top: 0 });
    expect(squareCrop(4000, 3000, 50, 50)).toEqual({ side: 3000, left: 500, top: 0 });
    expect(squareCrop(4000, 3000, 100, 0)).toEqual({ side: 3000, left: 1000, top: 0 });
  });
  it("вертикальный кадр: сдвиг только по Y", () => {
    expect(squareCrop(3000, 4000, 50, 100)).toEqual({ side: 3000, left: 0, top: 1000 });
  });
  it("мусор в фокусе — центр, выход за 0..100 — обрезается", () => {
    expect(clampPct(Number.NaN)).toBe(50);
    expect(clampPct(-5)).toBe(0);
    expect(clampPct(140)).toBe(100);
  });
});
