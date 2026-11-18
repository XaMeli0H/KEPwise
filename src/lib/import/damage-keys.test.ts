import { describe, expect, it } from "vitest";
import { damageKeysOf } from "./damage-keys";
import { normRef } from "./duplicates";

describe("damageKeysOf", () => {
  it("строит ключ из машины осмотра и нормализованного комментария", () => {
    const keys = damageKeysOf([
      { comment: "Kratzer  links", inspection: { vehicle_id: "v1" } },
      { comment: "Delle", inspection: [{ vehicle_id: "v2" }] },
    ]);
    expect(keys.has(`v1:${normRef("Kratzer  links")}`)).toBe(true);
    expect(keys.has(`v2:${normRef("Delle")}`)).toBe(true);
  });
  it("пропускает метки без комментария или без осмотра", () => {
    expect(damageKeysOf([
      { comment: null, inspection: { vehicle_id: "v1" } },
      { comment: "x", inspection: null },
    ]).size).toBe(0);
  });
});
