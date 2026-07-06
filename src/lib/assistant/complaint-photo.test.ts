import { describe, it, expect } from "vitest";
import { normalizeComplaintExtraction } from "./complaint-photo";

describe("normalizeComplaintExtraction", () => {
  it("пропускает валидные поля и режет длину", () => {
    const out = normalizeComplaintExtraction({
      parcelNumber: " 123456789 ",
      occurredOn: "2026-07-01",
      type: "damage",
      description: "x".repeat(600),
      value: 49.999,
      driver: "Ion Popescu",
    });
    expect(out.parcelNumber).toBe("123456789");
    expect(out.occurredOn).toBe("2026-07-01");
    expect(out.type).toBe("damage");
    expect(out.description).toHaveLength(500);
    expect(out.value).toBe(50);
    expect(out.driver).toBe("Ion Popescu");
  });

  it("мусор отбрасывает, не выдумывает", () => {
    const out = normalizeComplaintExtraction({
      occurredOn: "01.07.2026", // не ISO — мимо
      type: "explosion", // не из enum — мимо
      value: -5,
      parcelNumber: "",
    });
    expect(out).toEqual({});
  });

  it("не-объект — пустой результат", () => {
    expect(normalizeComplaintExtraction(null)).toEqual({});
    expect(normalizeComplaintExtraction("str")).toEqual({});
  });
});
