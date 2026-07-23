import { describe, expect, it } from "vitest";
import type { Subscription, SubscriptionStatus } from "@/types/database";
import { deriveBillingContext, grandfatheredContext } from "./access";

const NOW = new Date("2026-07-22T12:00:00.000Z");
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

describe("deriveBillingContext — отсутствие подписки (grandfathered)", () => {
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
  it("истёкший триал ⇒ full + needsPayment (до прогона cron)", () => {
    const c = deriveBillingContext(sub({ status: "trialing", trial_ends_at: iso(-1) }), NOW);
    expect(c.accessLevel).toBe("full");
    expect(c.inTrial).toBe(false);
    expect(c.needsPayment).toBe(true);
    expect(c.daysLeft).toBe(0);
  });
  it("граница: trial_ends_at == now ⇒ считается истёкшим", () => {
    const c = deriveBillingContext(sub({ status: "trialing", trial_ends_at: iso(0) }), NOW);
    expect(c.inTrial).toBe(false);
    expect(c.needsPayment).toBe(true);
  });
});

describe("deriveBillingContext — active", () => {
  it("⇒ full", () => {
    const c = deriveBillingContext(sub({ status: "active" }), NOW);
    expect(c.accessLevel).toBe("full");
    expect(c.needsPayment).toBe(false);
  });
});

describe("deriveBillingContext — past_due (грейс → read-only)", () => {
  it("в грейсе ⇒ full + inGrace + needsPayment + daysLeft", () => {
    const c = deriveBillingContext(sub({ status: "past_due", grace_ends_at: iso(3) }), NOW);
    expect(c.accessLevel).toBe("full");
    expect(c.inGrace).toBe(true);
    expect(c.needsPayment).toBe(true);
    expect(c.daysLeft).toBe(3);
  });
  it("после грейса ⇒ read_only", () => {
    const c = deriveBillingContext(sub({ status: "past_due", grace_ends_at: iso(-1) }), NOW);
    expect(c.accessLevel).toBe("read_only");
    expect(c.inGrace).toBe(false);
    expect(c.needsPayment).toBe(true);
  });
  it("без grace_ends_at ⇒ защитно read_only", () => {
    const c = deriveBillingContext(sub({ status: "past_due", grace_ends_at: null }), NOW);
    expect(c.accessLevel).toBe("read_only");
  });
});

describe("deriveBillingContext — read_only / suspended", () => {
  it("read_only ⇒ read_only", () => {
    expect(deriveBillingContext(sub({ status: "read_only", read_only_since: iso(-2) }), NOW).accessLevel).toBe(
      "read_only",
    );
  });
  it("suspended ⇒ blocked", () => {
    expect(deriveBillingContext(sub({ status: "suspended" }), NOW).accessLevel).toBe("blocked");
  });
});

describe("deriveBillingContext — canceled", () => {
  it("оплачено до конца периода ⇒ full", () => {
    const c = deriveBillingContext(
      sub({ status: "canceled", current_period_end: iso(10) }),
      NOW,
    );
    expect(c.accessLevel).toBe("full");
    expect(c.daysLeft).toBe(10);
  });
  it("после конца периода ⇒ read_only", () => {
    const c = deriveBillingContext(
      sub({ status: "canceled", current_period_end: iso(-1) }),
      NOW,
    );
    expect(c.accessLevel).toBe("read_only");
    expect(c.needsPayment).toBe(true);
  });
});
