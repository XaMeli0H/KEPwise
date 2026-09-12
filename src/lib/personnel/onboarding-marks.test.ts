import { describe, expect, it } from "vitest";
import { newMark, parseMark } from "./onboarding-marks";

describe("parseMark", () => {
  it("пустое значение — не сделано", () => {
    for (const v of [undefined, null, false, ""]) expect(parseMark(v)).toBeNull();
  });

  it("старые поколения: true и дата — сделано, автора нет", () => {
    expect(parseMark(true)).toEqual({ at: null, by: null });
    expect(parseMark("2026-09-10T08:00:00.000Z")).toEqual({ at: "2026-09-10T08:00:00.000Z", by: null });
  });

  it("новая отметка — когда и кто", () => {
    const m = newMark("user-1", new Date("2026-09-12T10:00:00Z"));
    expect(m).toEqual({ at: "2026-09-12T10:00:00.000Z", by: "user-1" });
    expect(parseMark(m)).toEqual(m);
  });

  it("мусор в объекте не роняет карточку", () => {
    expect(parseMark({ at: 5, by: {} })).toEqual({ at: null, by: null });
  });
});
