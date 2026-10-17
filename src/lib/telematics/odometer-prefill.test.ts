import { describe, expect, it } from "vitest";
import { prefillDecision, traceSource } from "./odometer-prefill";

const r = (km: number) => ({ km, at: "T" });

describe("prefillDecision", () => {
  it("skip без показания", () => expect(prefillDecision(null, 1000)).toBe("skip"));
  it("skip ниже текущего", () => expect(prefillDecision(r(999), 1000)).toBe("skip"));
  it("fill при равенстве", () => expect(prefillDecision(r(1000), 1000)).toBe("fill"));
  it("fill ниже порога скачка", () => expect(prefillDecision(r(5999), 1000)).toBe("fill"));
  it("jump на пороге", () => expect(prefillDecision(r(6000), 1000)).toBe("jump"));
});

describe("traceSource", () => {
  it("telematics при совпадении и filled", () =>
    expect(traceSource(152310, r(152310), true)).toEqual({ source: "telematics", telematicsKm: 152310, telematicsAt: "T" }));
  it("manual при правке", () =>
    expect(traceSource(152340, r(152310), true)).toEqual({ source: "manual", telematicsKm: 152310, telematicsAt: "T" }));
  it("manual без filled", () => expect(traceSource(152310, r(152310), false).source).toBe("manual"));
  it("manual без снимка", () =>
    expect(traceSource(5, null, true)).toEqual({ source: "manual", telematicsKm: null, telematicsAt: null }));
});
