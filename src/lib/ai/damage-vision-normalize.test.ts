import { describe, expect, it } from "vitest";
import {
  MAX_AI_MARKS,
  normalizeAiMarks,
  viewBoxSize,
} from "./damage-vision-normalize";

const validMark = {
  view: "left",
  zone_id: "door-front",
  damage_type: "scratch",
  severity: "light",
  point: { x: 200, y: 150 },
  confidence: 0.9,
};

describe("normalizeAiMarks", () => {
  it("returns empty result for garbage input", () => {
    expect(normalizeAiMarks(null)).toEqual({ marks: [], noDamageVisible: false });
    expect(normalizeAiMarks("x")).toEqual({ marks: [], noDamageVisible: false });
    expect(normalizeAiMarks({})).toEqual({ marks: [], noDamageVisible: false });
  });

  it("passes through a valid mark with resolved labelKey", () => {
    const { marks } = normalizeAiMarks({ marks: [validMark] });
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({
      view: "left",
      zoneId: "door-front",
      labelKey: "zoneDoorFront",
      damageType: "scratch",
      severity: "light",
      point: { x: 200, y: 150 },
      confidence: 0.9,
    });
  });

  it("drops marks with unknown view or zone", () => {
    const { marks } = normalizeAiMarks({
      marks: [
        { ...validMark, view: "bottom" },
        { ...validMark, zone_id: "no-such-panel" },
        // door-sliding есть только справа — слева зона невалидна
        { ...validMark, view: "left", zone_id: "door-sliding" },
      ],
    });
    expect(marks).toHaveLength(0);
  });

  it("accepts right-only sliding door zone on the right view", () => {
    const { marks } = normalizeAiMarks({
      marks: [{ ...validMark, view: "right", zone_id: "door-sliding" }],
    });
    expect(marks).toHaveLength(1);
    expect(marks[0].labelKey).toBe("zoneDoorSliding");
  });

  it("falls back to 'other' for unknown damage type, null for bad severity", () => {
    const { marks } = normalizeAiMarks({
      marks: [{ ...validMark, damage_type: "explosion", severity: "huge" }],
    });
    expect(marks[0].damageType).toBe("other");
    expect(marks[0].severity).toBeNull();
  });

  it("clamps points into the view's viewBox and drops non-finite points", () => {
    const { marks } = normalizeAiMarks({
      marks: [
        { ...validMark, point: { x: -50, y: 9999 } },
        { ...validMark, point: { x: "abc", y: 10 } },
        { ...validMark, point: undefined },
      ],
    });
    expect(marks).toHaveLength(1);
    const { width, height } = viewBoxSize("left");
    expect(marks[0].point).toEqual({ x: 0, y: height });
    expect(width).toBe(640);
  });

  it("clamps confidence to 0..1 and defaults to 0.5", () => {
    const { marks } = normalizeAiMarks({
      marks: [
        { ...validMark, confidence: 7 },
        { ...validMark, confidence: "n/a" },
      ],
    });
    expect(marks[0].confidence).toBe(1);
    expect(marks[1].confidence).toBe(0.5);
  });

  it("caps the number of marks at MAX_AI_MARKS", () => {
    const { marks } = normalizeAiMarks({
      marks: Array.from({ length: 20 }, () => ({ ...validMark })),
    });
    expect(marks).toHaveLength(MAX_AI_MARKS);
  });

  it("propagates no_damage_visible", () => {
    expect(normalizeAiMarks({ no_damage_visible: true }).noDamageVisible).toBe(true);
  });
});

describe("viewBoxSize", () => {
  it("front/rear are 640x320, sides and top 640x300", () => {
    expect(viewBoxSize("front")).toEqual({ width: 640, height: 320 });
    expect(viewBoxSize("rear")).toEqual({ width: 640, height: 320 });
    expect(viewBoxSize("left")).toEqual({ width: 640, height: 300 });
    expect(viewBoxSize("right")).toEqual({ width: 640, height: 300 });
    expect(viewBoxSize("top")).toEqual({ width: 640, height: 300 });
  });
});
