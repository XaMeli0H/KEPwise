// Момент проведения бумажного листа (DT2): дата и время вводятся в поясе
// организации и становятся моментом UTC; будущее — отказ.
import { describe, expect, it } from "vitest";
import { heldAtIso, heldAtProblem } from "./held-at";

describe("heldAtIso", () => {
  it("летнее время Берлина: 10:30 = 08:30 UTC", () => {
    expect(heldAtIso("2026-06-15", "10:30", "Europe/Berlin")).toBe("2026-06-15T08:30:00.000Z");
  });
  it("зимнее время Берлина: 10:30 = 09:30 UTC", () => {
    expect(heldAtIso("2026-01-15", "10:30", "Europe/Berlin")).toBe("2026-01-15T09:30:00.000Z");
  });
  it("полночь не уезжает во вчера", () => {
    expect(heldAtIso("2026-03-01", "00:15", "Europe/Berlin")).toBe("2026-02-28T23:15:00.000Z");
  });
  it("неверный ввод — null (30 февраля, 25:00, пусто)", () => {
    expect(heldAtIso("2026-02-30", "10:00", "Europe/Berlin")).toBeNull();
    expect(heldAtIso("2026-02-10", "25:00", "Europe/Berlin")).toBeNull();
    expect(heldAtIso("", "", "Europe/Berlin")).toBeNull();
  });
});

describe("heldAtProblem", () => {
  const now = new Date("2026-09-28T10:00:00Z");
  it("прошлое — годится (история до KEPwise)", () => {
    expect(heldAtProblem(heldAtIso("2024-03-05", "09:00", "Europe/Berlin"), "2024-03-05", "2026-09-28", now)).toBeNull();
  });
  it("завтра или позже, чем сейчас, — «в будущем»", () => {
    expect(heldAtProblem(heldAtIso("2026-09-29", "09:00", "Europe/Berlin"), "2026-09-29", "2026-09-28", now)).toBe("future");
    expect(heldAtProblem(heldAtIso("2026-09-28", "18:00", "Europe/Berlin"), "2026-09-28", "2026-09-28", now)).toBe("future");
  });
  it("неразобранный ввод — invalid", () => {
    expect(heldAtProblem(null, "2026-09-28", "2026-09-28", now)).toBe("invalid");
  });
});
