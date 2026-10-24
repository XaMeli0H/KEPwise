import { describe, expect, it } from "vitest";
import { plateLayout, platePresentation } from "./plate";
import { VAN_SKETCH } from "./paths";

describe("госномер на схеме (23.10)", () => {
  it("номер пишется как на табличке: дефис → пробел", () => {
    expect(platePresentation("B-KEP 1001")).toBe("B KEP 1001");
    expect(platePresentation(" KW BL 21 ")).toBe("KW BL 21");
  });

  it("табличка есть спереди и сзади и только там, в пропорции настоящей (≈4.7:1)", () => {
    for (const view of ["front", "rear"] as const) {
      const plates = VAN_SKETCH[view].decor.filter((d) => d.plate);
      expect(plates).toHaveLength(1);
      const r = plates[0].shape as { w: number; h: number };
      expect(r.w / r.h).toBeGreaterThan(4.4);
      expect(r.w / r.h).toBeLessThan(5);
    }
    expect(VAN_SKETCH.left.decor.some((d) => d.plate)).toBe(false);
    expect(VAN_SKETCH.top.decor.some((d) => d.plate)).toBe(false);
  });

  it("раскладка: полоса ЕС со звёздами слева, код округа, буквы без печатей между ними; длинный номер ужимается в поле", () => {
    const shape = VAN_SKETCH.front.decor.find((d) => d.plate)!.shape;
    const rect = shape as { x: number; w: number };
    const l = plateLayout(shape, "B-KEP 1003")!;
    expect(l.strip.x).toBe(rect.x);
    expect(l.stars.points).toHaveLength(12);
    expect(l.text.district.value).toBe("B");
    expect(l.text.rest?.value).toBe("KEP 1003");
    expect("seals" in l).toBe(false);
    expect(l.text.district.x).toBeGreaterThan(l.strip.x + l.strip.w);
    const long = plateLayout(shape, "MOL-AB 12345E")!;
    expect(long.text.fontSize).toBeLessThan(l.text.fontSize);
    // Правый край текста не выходит за табличку.
    expect(long.text.rest!.x + long.text.rest!.value.length * long.text.fontSize * 0.55).toBeLessThanOrEqual(rect.x + rect.w);
    expect(plateLayout(shape, "KW BL 21")!.text.rest?.value).toBe("BL 21");
    expect(plateLayout(shape, null)).toBeNull();
    expect(plateLayout(shape, "   ")).toBeNull();
  });
});
