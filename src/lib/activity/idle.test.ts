import { describe, expect, it } from "vitest";
import { ACTIVE_WINDOW_MS, presenceIsActive } from "./idle";

describe("чистый онлайн: присутствие только при вводе в последнее окно", () => {
  const now = 1_000_000_000;
  it("клик минуту назад — в приложении", () => {
    expect(presenceIsActive(now - 60_000, now)).toBe(true);
  });
  it("ровно окно назад — ещё в приложении, дальше — нет", () => {
    expect(presenceIsActive(now - ACTIVE_WINDOW_MS, now)).toBe(true);
    expect(presenceIsActive(now - ACTIVE_WINDOW_MS - 1, now)).toBe(false);
  });
  it("вкладка открыта, но ввода не было ни разу — не считаем", () => {
    expect(presenceIsActive(0, now)).toBe(false);
  });
});
