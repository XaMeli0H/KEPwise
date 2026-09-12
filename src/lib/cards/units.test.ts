import { describe, expect, it } from "vitest";
import { cardBadgeVisible, cardMetricsApply, cardUnitKeys } from "./units";

describe("cardUnitKeys", () => {
  it("электро — кВт·ч, остальное — литры", () => {
    expect(cardUnitKeys("electric").unit).toBe("fuelKwh");
    expect(cardUnitKeys("diesel").unit).toBe("fuelLitersUnit");
    expect(cardUnitKeys("adblue").unit).toBe("fuelLitersUnit");
    expect(cardUnitKeys(null).unit).toBe("fuelLitersUnit");
  });
});

describe("cardMetricsApply", () => {
  it("AdBlue — никогда", () => {
    expect(cardMetricsApply("adblue", "diesel")).toBe(false);
    expect(cardMetricsApply("adblue", null)).toBe(false);
  });
  it("род топлива карты и машины должен совпадать", () => {
    expect(cardMetricsApply("diesel", "diesel")).toBe(true);
    expect(cardMetricsApply("petrol", "diesel")).toBe(true);
    expect(cardMetricsApply("electric", "electric")).toBe(true);
    expect(cardMetricsApply("electric", "diesel")).toBe(false);
    expect(cardMetricsApply("diesel", "electric")).toBe(false);
  });
  it("без машины — применимо (строка сама скажет про закрепление)", () => {
    expect(cardMetricsApply("diesel", null)).toBe(true);
  });
});

describe("cardBadgeVisible", () => {
  it("только электро и AdBlue", () => {
    expect(cardBadgeVisible("diesel")).toBe(false);
    expect(cardBadgeVisible("petrol")).toBe(false);
    expect(cardBadgeVisible("electric")).toBe(true);
    expect(cardBadgeVisible("adblue")).toBe(true);
  });
});
