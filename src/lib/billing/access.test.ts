import { describe, expect, it } from "vitest";
import type { Subscription, SubscriptionStatus } from "@/types/database";
import {
  readOnlyOrgIds,
  type SubscriptionAccessRow,
  deriveBillingContext,
  grandfatheredContext,
  extendedPeriodEnd,
  trialEndsAtFrom,
  TRIAL_DAYS,
  zonedDayStart,
  validUntilToIso,
  validUntilFromIso,
  validUntilForSave,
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
    annual_paid_until: null,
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

describe("«действует до» — дата включительно в поясе компании (QA 14.09, E6)", () => {
  const BER = "Europe/Berlin";
  const at = (iso: string) => new Date(iso);
  const active = (end: string | null) => sub({ status: "active", current_period_end: end });

  it("начало дня в поясе: лето UTC+2, зима UTC+1, дни перевода часов", () => {
    expect(zonedDayStart("2026-10-14", BER).toISOString()).toBe("2026-10-13T22:00:00.000Z");
    expect(zonedDayStart("2026-12-01", BER).toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(zonedDayStart("2026-03-29", BER).toISOString()).toBe("2026-03-28T23:00:00.000Z"); // переход на летнее
    expect(zonedDayStart("2026-03-30", BER).toISOString()).toBe("2026-03-29T22:00:00.000Z");
    expect(zonedDayStart("2026-10-25", BER).toISOString()).toBe("2026-10-24T22:00:00.000Z"); // переход на зимнее
    expect(zonedDayStart("2026-10-26", BER).toISOString()).toBe("2026-10-25T23:00:00.000Z");
    expect(zonedDayStart("2026-10-14", "Europe/London").toISOString()).toBe("2026-10-13T23:00:00.000Z");
  });

  it("круг: введённая дата возвращается той же датой", () => {
    for (const d of ["2026-10-14", "2026-03-28", "2026-03-29", "2026-10-24", "2026-10-25", "2026-12-31", "2028-02-29"]) {
      expect(validUntilFromIso(validUntilToIso(d, BER), BER)).toBe(d);
      expect(validUntilFromIso(validUntilToIso(d, "Europe/Istanbul"), "Europe/Istanbul")).toBe(d);
    }
  });

  it("весь день D — полный доступ; с 00:00 следующего дня — только чтение", () => {
    const end = validUntilToIso("2026-10-14", BER);
    expect(deriveBillingContext(active(end), at("2026-10-14T00:30:00+02:00")).accessLevel).toBe("full"); // бывшие 02:00
    expect(deriveBillingContext(active(end), at("2026-10-14T23:59:59+02:00")).accessLevel).toBe("full");
    expect(deriveBillingContext(active(end), at("2026-10-15T00:00:00+02:00")).accessLevel).toBe("read_only");
  });

  it("граница в день перевода часов: 25.10 длится 25 часов, доступ — все 25", () => {
    const end = validUntilToIso("2026-10-25", BER);
    expect(deriveBillingContext(active(end), at("2026-10-25T23:59:59+01:00")).accessLevel).toBe("full");
    expect(deriveBillingContext(active(end), at("2026-10-26T00:00:00+01:00")).accessLevel).toBe("read_only");
    const spring = validUntilToIso("2026-03-29", BER);
    expect(deriveBillingContext(active(spring), at("2026-03-29T23:59:59+02:00")).accessLevel).toBe("full");
    expect(deriveBillingContext(active(spring), at("2026-03-30T00:00:00+02:00")).accessLevel).toBe("read_only");
  });

  it("момент «+30 дней» — подпись показывает последний полный день", () => {
    // Нажали в 14:37 по Берлину 14.09 → доступ до 14:37 14.10 → полный день — 13.10.
    const end = extendedPeriodEnd(null, at("2026-09-14T14:37:00+02:00"), 30);
    expect(validUntilFromIso(end, BER)).toBe("2026-10-13");
    // Старые записи полуночью UTC (= 02:00 по Берлину) честно показываются днём раньше.
    expect(validUntilFromIso("2026-10-14T00:00:00.000Z", BER)).toBe("2026-10-13");
    expect(validUntilFromIso(null, BER)).toBe("");
  });

  it("сохранение: нетронутое поле не срезает момент до полуночи; изменённое — конец дня", () => {
    const end = extendedPeriodEnd(null, at("2026-09-14T14:37:00+02:00"), 30);
    expect(validUntilForSave("2026-10-13", end, BER)).toBe(end);
    expect(validUntilForSave("2026-10-20", end, BER)).toBe("2026-10-20T22:00:00.000Z");
    expect(validUntilForSave("", end, BER)).toBeNull();
    expect(validUntilToIso("garbage", BER)).toBeNull();
  });
});

// /qa 26.09, T3: кроны (точки KEPgeo, ночная телематика) считали read_only по
// колонке `status`, а приложение — ещё и по датам. Истёкший триал до прогона
// subscriptions-sweep: приложение уже закрыло запись, крон фирму ещё тянул.
describe("readOnlyOrgIds — то же правило, что у приложения", () => {
  const now = new Date("2026-09-26T10:00:00Z");
  const row = (organization_id: string, over: Partial<SubscriptionAccessRow>): SubscriptionAccessRow => ({
    organization_id,
    status: "active",
    trial_ends_at: null,
    current_period_end: null,
    read_only_since: null,
    ...over,
  });

  it("статус read_only, истёкший триал и истёкший период — read_only; живые — нет", () => {
    const ids = readOnlyOrgIds(
      [
        row("status", { status: "read_only" }),
        row("trial-expired", { status: "trialing", trial_ends_at: "2026-09-25T00:00:00Z" }),
        row("period-expired", { status: "active", current_period_end: "2026-09-26T09:59:00Z" }),
        row("trial-live", { status: "trialing", trial_ends_at: "2026-10-01T00:00:00Z" }),
        row("active-open", { status: "active" }),
      ],
      now,
    );
    expect([...ids].sort()).toEqual(["period-expired", "status", "trial-expired"]);
  });

  it("совпадает с deriveBillingContext для каждой строки", () => {
    const rows = [row("a", { status: "trialing", trial_ends_at: "2026-09-26T10:00:00Z" }), row("b", { status: "active", current_period_end: "2026-09-26T10:00:01Z" })];
    const ids = readOnlyOrgIds(rows, now);
    for (const r of rows) {
      expect(ids.has(r.organization_id)).toBe(deriveBillingContext(r as Subscription, now).accessLevel === "read_only");
    }
  });
});
