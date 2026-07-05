import { describe, expect, it } from "vitest";
import {
  MAX_AI_MARKS,
  normalizeAiMarks,
  viewBoxSize,
  zoneBBox,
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
      markKind: "point",
      points: [{ x: 200, y: 150 }],
      confidence: 0.9,
    });
  });

  it("turns a valid box into an ellipse stroke clipped to the zone", () => {
    const zone = zoneBBox("left", "door-front")!;
    const { marks } = normalizeAiMarks({
      marks: [
        {
          ...validMark,
          box: { x: zone.minX + 5, y: zone.minY + 5, w: 60, h: 30 },
        },
      ],
    });
    expect(marks[0].markKind).toBe("stroke");
    expect(marks[0].points.length).toBeGreaterThanOrEqual(10);
    for (const p of marks[0].points) {
      expect(p.x).toBeGreaterThanOrEqual(zone.minX - 1);
      expect(p.x).toBeLessThanOrEqual(zone.maxX + 1);
      expect(p.y).toBeGreaterThanOrEqual(zone.minY - 1);
      expect(p.y).toBeLessThanOrEqual(zone.maxY + 1);
    }
  });

  it("degenerate or out-of-zone box falls back to a point", () => {
    const { marks } = normalizeAiMarks({
      marks: [
        { ...validMark, box: { x: 200, y: 150, w: 2, h: 2 } }, // слишком мал
        { ...validMark, box: { x: -500, y: -500, w: 10, h: 10 } }, // вне зоны
      ],
    });
    expect(marks[0].markKind).toBe("point");
    expect(marks[1].markKind).toBe("point");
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

  it("drops non-finite points and snaps out-of-zone points into the zone", () => {
    const { marks } = normalizeAiMarks({
      marks: [
        { ...validMark, point: { x: -50, y: 9999 } }, // мимо кузова → центр зоны
        { ...validMark, point: { x: "abc", y: 10 } },
        { ...validMark, point: undefined },
      ],
    });
    expect(marks).toHaveLength(1);
    const box = zoneBBox("left", "door-front")!;
    const p = marks[0].points[0];
    expect(p.x).toBeGreaterThanOrEqual(box.minX);
    expect(p.x).toBeLessThanOrEqual(box.maxX);
    expect(p.y).toBeGreaterThanOrEqual(box.minY);
    expect(p.y).toBeLessThanOrEqual(box.maxY);
  });

  it("keeps points that are already inside the zone", () => {
    const box = zoneBBox("left", "door-front")!;
    const inside = { x: (box.minX + box.maxX) / 2 + 3, y: (box.minY + box.maxY) / 2 - 2 };
    const { marks } = normalizeAiMarks({ marks: [{ ...validMark, point: inside }] });
    expect(marks[0].points[0]).toEqual(inside);
  });

  it("mirrors the zone bbox for the right view (метки в экранных координатах)", () => {
    const left = zoneBBox("left", "fender-front")!;
    const right = zoneBBox("right", "fender-front")!;
    const { width } = viewBoxSize("right");
    // Переднее крыло слева на виде left → справа на виде right
    expect(right.minX).toBeCloseTo(width - left.maxX, 5);
    expect(right.maxX).toBeCloseTo(width - left.minX, 5);
    expect(right.minY).toBe(left.minY);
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
