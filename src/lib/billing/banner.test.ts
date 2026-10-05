import { describe, expect, it } from "vitest";
import { grandfatheredContext } from "./access";
import { billingBannerState } from "./banner";
import type { BillingContext } from "@/types/database";

const trial = (daysLeft: number | null): BillingContext => ({
  ...grandfatheredContext(),
  status: "trialing",
  grandfathered: false,
  inTrial: true,
  daysLeft,
});
const readOnly: BillingContext = {
  ...grandfatheredContext(),
  status: "read_only",
  grandfathered: false,
  accessLevel: "read_only",
  needsPayment: true,
};

describe("billingBannerState — пробный период", () => {
  it("больше недели до конца — плашки нет", () => {
    expect(billingBannerState(trial(30), true)).toBeNull();
    expect(billingBannerState(trial(8), true)).toBeNull();
  });

  it("7…4 дня — жёлтая, без ссылки на оплату", () => {
    expect(billingBannerState(trial(7), true)).toEqual({ kind: "trial", severity: "warning", daysLeft: 7, showPay: false });
    expect(billingBannerState(trial(4), true)).toMatchObject({ severity: "warning" });
  });

  it("3 дня и меньше — красная, со ссылкой на оплату", () => {
    expect(billingBannerState(trial(3), true)).toEqual({ kind: "trial", severity: "danger", daysLeft: 3, showPay: true });
    expect(billingBannerState(trial(0), true)).toMatchObject({ severity: "danger", daysLeft: 0 });
  });

  it("без права на подписку пробную плашку не видно даже в последний день", () => {
    expect(billingBannerState(trial(1), false)).toBeNull();
  });

  it("неизвестный срок — молчим, а не «0 дней»", () => {
    expect(billingBannerState(trial(null), true)).toBeNull();
  });
});

describe("billingBannerState — только просмотр", () => {
  it("видят все; ссылку на оплату — только кто может открыть подписку", () => {
    expect(billingBannerState(readOnly, true)).toEqual({ kind: "read_only", showPay: true });
    expect(billingBannerState(readOnly, false)).toEqual({ kind: "read_only", showPay: false });
  });

  it("оплаченная подписка и старые фирмы без подписки — без плашки", () => {
    expect(billingBannerState(grandfatheredContext(), true)).toBeNull();
    expect(billingBannerState({ ...grandfatheredContext(), status: "active", grandfathered: false, daysLeft: 2 }, true)).toBeNull();
  });
});
