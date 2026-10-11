import { describe, expect, it } from "vitest";
import { statusWasHeld } from "./status-hold";

describe("statusWasHeld", () => {
  it("статус не просили менять — держать нечего", () => {
    expect(statusWasHeld(undefined, "in_maintenance")).toBe(false);
    expect(statusWasHeld(null, "in_maintenance")).toBe(false);
  });
  it("база вернула то, что просили", () => {
    expect(statusWasHeld("active", "active")).toBe(false);
  });
  it("база оставила другой — статус держит ремонт", () => {
    expect(statusWasHeld("active", "out_of_service")).toBe(true);
  });
  it("ответа о статусе нет — не выдумываем удержание", () => {
    expect(statusWasHeld("active", undefined)).toBe(false);
  });
});
