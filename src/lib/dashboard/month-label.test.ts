import { describe, expect, it } from "vitest";
import { monthUpTo } from "./month-label";

describe("monthUpTo", () => {
  it("текущий месяц по сегодня — «октябрь, по 5-е»", () => {
    expect(monthUpTo("2026-10-05", "ru")).toBe("октябрь, по 5-е");
  });
  it("день без нуля, месяц полностью", () => {
    expect(monthUpTo("2026-02-28", "ru")).toBe("февраль, по 28-е");
  });
});
