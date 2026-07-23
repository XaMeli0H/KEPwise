import { describe, expect, it } from "vitest";
import type { Coupon } from "@/types/database";
import {
  annualGrossCents,
  applyDiscount,
  computePrice,
  couponValidity,
  monthlyGrossCents,
  PRICING,
} from "./pricing";

describe("monthlyGrossCents / annualGrossCents (ab 5, линейно)", () => {
  it("линейно: база + N×цена", () => {
    expect(monthlyGrossCents(8)).toBe(2900 + 8 * 2000); // 18900
  });
  it("клампит минимум до 5 машин", () => {
    expect(monthlyGrossCents(3)).toBe(2900 + 5 * 2000); // 12900
    expect(monthlyGrossCents(0)).toBe(monthlyGrossCents(5));
  });
  it("годовая = 10 месяцев (2 бесплатно)", () => {
    expect(annualGrossCents(8)).toBe(monthlyGrossCents(8) * (12 - PRICING.annualFreeMonths));
  });
  it("override база/за-машину применяется", () => {
    expect(monthlyGrossCents(10, { baseCents: 0, perVehicleCents: 1000 })).toBe(10000);
  });
});

describe("applyDiscount", () => {
  it("percent", () => {
    expect(applyDiscount(10000, { kind: "percent", value: 10 })).toBe(9000);
  });
  it("fixed", () => {
    expect(applyDiscount(10000, { kind: "fixed", value: 3000 })).toBe(7000);
  });
  it("клампит до 0", () => {
    expect(applyDiscount(1000, { kind: "fixed", value: 5000 })).toBe(0);
  });
});

describe("computePrice — precedence", () => {
  it("интро-цена побеждает абсолютно (ничего не стакается)", () => {
    const b = computePrice({
      vehicleCount: 8,
      cycle: "monthly",
      intro: { priceCents: 9900 },
      coupon: { kind: "percent", value: 50 },
      manualDiscount: { kind: "fixed", value: 5000 },
    });
    expect(b.netCents).toBe(9900);
    expect(b.appliedDiscounts.map((d) => d.source)).toEqual(["intro"]);
  });
  it("интро на годовой цикл × (12 - free)", () => {
    const b = computePrice({ vehicleCount: 8, cycle: "annual", intro: { priceCents: 9900 } });
    expect(b.netCents).toBe(9900 * (12 - PRICING.annualFreeMonths));
  });
  it("берёт ЛУЧШУЮ из ручной и купона (без стакинга)", () => {
    const gross = monthlyGrossCents(8); // 18900
    const b = computePrice({
      vehicleCount: 8,
      cycle: "monthly",
      manualDiscount: { kind: "percent", value: 10 }, // -1890
      coupon: { kind: "fixed", value: 5000 }, // -5000 (лучше)
    });
    expect(b.discountCents).toBe(5000);
    expect(b.netCents).toBe(gross - 5000);
    expect(b.appliedDiscounts[0].source).toBe("coupon");
  });
  it("без скидок ⇒ net=gross, appliedDiscounts пуст", () => {
    const b = computePrice({ vehicleCount: 8, cycle: "monthly" });
    expect(b.netCents).toBe(monthlyGrossCents(8));
    expect(b.appliedDiscounts).toHaveLength(0);
  });
});

const NOW = new Date("2026-07-22T12:00:00.000Z");
const DAY = 86_400_000;
function coupon(partial: Partial<Coupon>): Coupon {
  return {
    id: "c1",
    code: "SAVE",
    kind: "percent",
    value: 20,
    currency: "EUR",
    applies_to: "both",
    max_redemptions: null,
    redeemed_count: 0,
    valid_from: null,
    valid_until: null,
    active: true,
    note: null,
    created_by: null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    ...partial,
  };
}

describe("couponValidity", () => {
  const ctx = { now: NOW, cycle: "monthly" as const, alreadyRedeemed: false };
  it("валидный купон ⇒ ok", () => {
    expect(couponValidity(coupon({}), ctx)).toEqual({ ok: true });
  });
  it("неактивный", () => {
    expect(couponValidity(coupon({ active: false }), ctx).error).toBe("inactive");
  });
  it("ещё не начался", () => {
    expect(
      couponValidity(coupon({ valid_from: new Date(NOW.getTime() + DAY).toISOString() }), ctx).error,
    ).toBe("not_started");
  });
  it("истёк", () => {
    expect(
      couponValidity(coupon({ valid_until: new Date(NOW.getTime() - DAY).toISOString() }), ctx).error,
    ).toBe("expired");
  });
  it("не тот цикл", () => {
    expect(couponValidity(coupon({ applies_to: "annual" }), ctx).error).toBe("wrong_cycle");
  });
  it("исчерпан лимит погашений", () => {
    expect(couponValidity(coupon({ max_redemptions: 5, redeemed_count: 5 }), ctx).error).toBe(
      "max_redemptions",
    );
  });
  it("уже погашен этой орг", () => {
    expect(couponValidity(coupon({}), { ...ctx, alreadyRedeemed: true }).error).toBe(
      "already_redeemed",
    );
  });
});
