import { describe, expect, it } from "vitest";
import { metersBetween } from "./geo";

describe("metersBetween", () => {
  it("Berlin Hbf → Alexanderplatz ≈ 3 km", () => {
    const d = metersBetween({ lat: 52.525, lon: 13.369 }, { lat: 52.5219, lon: 13.4132 });
    expect(Math.abs(d - 3000)).toBeLessThan(200);
  });
  it("та же точка — 0", () => {
    const a = { lat: 52.5, lon: 13.4 };
    expect(metersBetween(a, a)).toBe(0);
  });
});
