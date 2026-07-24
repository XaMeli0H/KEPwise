import { describe, expect, it } from "vitest";
import type { Subscription, SubscriptionStatus } from "@/types/database";
import {
  deriveBillingContext,
  grandfatheredContext,
  extendedPeriodEnd,
  trialEndsAtFrom,
  TRIAL_DAYS,
} from "./access";

const NOW = new Date("2026-07-24T12:00:00.000Z");
const nowMs = NOW.getTime();
const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(nowMs + offsetDays * DAY).toISOString();

function sub(partial: Partial<Subscription> & { status: SubscriptionStatus }): Subscription {
  return {
    id: "s1",
    organization_id: "o1",
    billing_cycle: "monthly",
    billable_vehicle_count: 8,
    base_price_cents: null,
    per_vehicle_price_cents: null,
    currency: "EUR",
    trial_ends_at: null,
    current_period_start: null,
    current_period_end: null,
    grace_ends_at: null,
    read_only_since: null,
    cancel_at_period_end: false,
    canceled_at: null,
    intro_price_cents: null,
    intro_ends_at: null,
    manual_discount_kind: null,
    manual_discount_value: null,
    manual_discount_note: null,
    coupon_id: null,
    provider: null,
    provider_subscription_id: null,
    provider_customer_id: null,
    created_at: iso(-30),
    updated_at: iso(-1),
    ...partial,
  };
}

describe("TRIAL_DAYS", () => {
  it("= 30", () => expect(TRIAL_DAYS).toBe(30));
});

describe("deriveBillingContext — нет подписки (grandfathered)", () => {
  it("нет строки ⇒ полный доступ", () => {
    expect(deriveBillingContext(null, NOW)).toEqual(grandfatheredContext());
    expect(deriveBillingContext(undefined, NOW).accessLevel).toBe("full");
    expect(deriveBillingContext(null, NOW).grandfathered).toBe(true);
  });
});

describe("deriveBillingContext — trialing", () => {
  it("активный триал ⇒ full, inTrial, daysLeft", () => {
    const c = deriveBillingContext(sub({ status: "trialing", trial_ends_at: iso(5) }), NOW);
    expect(c.accessLevel).toBe("full");
    expect(c.inTrial).toBe(true);
    expect(c.needsPayment).toBe(false);
    expect(c.daysLeft).toBe(5);
  });
  it("daysLeft округляется вверх", () => {
    const c = deriveBillingContext(sub({ status: "trialing", trial_ends_at: iso(1.5) }), NOW);
    expect(c.daysLeft).toBe(2);
  });
  it("истёкший триал ⇒ read_only (защитно, до прогона cron)", () => {
    const c = deriveBillingContext(sub({ status: "trialing", trial_ends_at: iso(-1) }), NOW);
    expect(c.accessLevel).toBe("read_only");
    expect(c.inTrial).toBe(false);
    expect(c.needsPayment).toBe(true);
  });
  it("граница: trial_ends_at == now ⇒ read_only", () => {
    const c = deriveBillingContext(sub({ status: "trialing", trial_ends_at: iso(0) }), NOW);
    expect(c.accessLevel).toBe("read_only");
  });
});

describe("deriveBillingContext — active", () => {
  it("без даты окончания ⇒ full, бессрочно (daysLeft null)", () => {
    const c = deriveBillingContext(sub({ status: "active", current_period_end: null }), NOW);
    expect(c.accessLevel).toBe("full");
    expect(c.needsPayment).toBe(false);
    expect(c.daysLeft).toBeNull();
  });
  it("оплачено до будущей даты ⇒ full + daysLeft", () => {
    const c = deriveBillingContext(sub({ status: "active", current_period_end: iso(10) }), NOW);
    expect(c.accessLevel).toBe("full");
    expect(c.daysLeft).toBe(10);
  });
  it("оплаченный период истёк ⇒ read_only (защитно)", () => {
    const c = deriveBillingContext(sub({ status: "active", current_period_end: iso(-1) }), NOW);
    expect(c.accessLevel).toBe("read_only");
    expect(c.needsPayment).toBe(true);
  });
});

describe("deriveBillingContext — read_only", () => {
  it("⇒ read_only", () => {
    const c = deriveBillingContext(sub({ status: "read_only", read_only_since: iso(-2) }), NOW);
    expect(c.accessLevel).toBe("read_only");
    expect(c.needsPayment).toBe(true);
  });
});

describe("trialEndsAtFrom", () => {
  it("created_at + 30 дней", () => {
    expect(trialEndsAtFrom("2026-07-01T00:00:00.000Z")).toBe("2026-07-31T00:00:00.000Z");
  });
});

describe("extendedPeriodEnd", () => {
  it("от now, если конца нет", () => {
    expect(extendedPeriodEnd(null, NOW, 30)).toBe(iso(30));
  });
  it("от now, если конец в прошлом", () => {
    expect(extendedPeriodEnd(iso(-5), NOW, 30)).toBe(iso(30));
  });
  it("от текущего конца, если он в будущем (наращивание)", () => {
    expect(extendedPeriodEnd(iso(10), NOW, 30)).toBe(iso(40));
  });
});
