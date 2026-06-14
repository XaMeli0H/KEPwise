import { describe, expect, it } from "vitest";
import { ONBOARDING_ITEMS, onboardingProgress } from "./onboarding";

describe("ONBOARDING_ITEMS", () => {
  it("is the 8 checklist items from the spec", () => {
    expect(ONBOARDING_ITEMS).toEqual([
      "contract", "id", "clothing", "scanner",
      "training", "vehicle", "card", "tour",
    ]);
  });
});

describe("onboardingProgress", () => {
  it("is 0% for an empty state", () => {
    const p = onboardingProgress({});
    expect(p).toEqual({ done: 0, total: 8, percent: 0, missing: [...ONBOARDING_ITEMS] });
  });
  it("counts only truthy items and lists the missing ones", () => {
    const p = onboardingProgress({ contract: "2026-06-01", id: true, clothing: null });
    expect(p.done).toBe(2);
    expect(p.percent).toBe(25);
    expect(p.missing).toEqual(["clothing", "scanner", "training", "vehicle", "card", "tour"]);
  });
  it("is 100% when every item is set", () => {
    const full = Object.fromEntries(ONBOARDING_ITEMS.map((i) => [i, true]));
    expect(onboardingProgress(full)).toMatchObject({ done: 8, percent: 100, missing: [] });
  });
});
