// Цены и скидки — ЧИСТАЯ логика (без I/O). Линейный тариф «ab 5»: база + N×цена/машина.
// Источник истины по прайсу; при включении реальных цен на лендинге сюда же переносится
// формула из src/components/landing/price-calculator.tsx (сейчас заглушка 29€ + 20€/машина).
import type { BillingCycle, Coupon, DiscountKind } from "@/types/database";

export const PRICING = {
  currency: "EUR",
  baseCents: 2900, // 29,00 € базовая плата
  perVehicleCents: 2000, // 20,00 € за машину
  minVehicles: 5, // сегмент «ab 5 Fahrzeugen»
  annualFreeMonths: 2, // годовая = платишь за 10 месяцев
} as const;

export interface PriceOverride {
  baseCents?: number | null;
  perVehicleCents?: number | null;
}
export interface DiscountSpec {
  kind: DiscountKind;
  value: number; // percent 1..100 | fixed центы
}
export interface AppliedDiscount {
  source: "intro" | "manual" | "coupon";
  amountCents: number;
}
export interface PriceBreakdown {
  grossCents: number;
  discountCents: number;
  netCents: number;
  currency: string;
  cycle: BillingCycle;
  appliedDiscounts: AppliedDiscount[];
}

export function monthlyGrossCents(vehicles: number, override?: PriceOverride): number {
  const base = override?.baseCents ?? PRICING.baseCents;
  const perVehicle = override?.perVehicleCents ?? PRICING.perVehicleCents;
  const billable = Math.max(vehicles, PRICING.minVehicles);
  return base + billable * perVehicle;
}

export function annualGrossCents(vehicles: number, override?: PriceOverride): number {
  return monthlyGrossCents(vehicles, override) * (12 - PRICING.annualFreeMonths);
}

export function grossForCycle(
  vehicles: number,
  cycle: BillingCycle,
  override?: PriceOverride,
): number {
  return cycle === "annual"
    ? annualGrossCents(vehicles, override)
    : monthlyGrossCents(vehicles, override);
}

/** Применяет одну скидку к сумме; всегда >= 0. */
export function applyDiscount(cents: number, spec: DiscountSpec): number {
  const out =
    spec.kind === "percent"
      ? Math.round((cents * (100 - spec.value)) / 100)
      : cents - spec.value;
  return Math.max(0, out);
}

export interface ComputePriceInput {
  vehicleCount: number;
  cycle: BillingCycle;
  override?: PriceOverride;
  // Интро-цена (уже проверено, что активна): абсолютный МЕСЯЧНЫЙ прайс. Побеждает всё.
  intro?: { priceCents: number };
  manualDiscount?: DiscountSpec;
  coupon?: DiscountSpec;
}

/**
 * Итоговая цена с учётом скидок. Порядок применения:
 *   1. Интро-цена побеждает абсолютно (ничего не стакается).
 *   2. Годовая скидка встроена в цикл (annualGrossCents), не отдельная скидка.
 *   3. Между ручной скидкой и купоном — берём ЛУЧШУЮ для клиента (без стакинга).
 *   4. netCents >= 0.
 */
export function computePrice(input: ComputePriceInput): PriceBreakdown {
  const { vehicleCount, cycle, override, intro, manualDiscount, coupon } = input;
  const grossCents = grossForCycle(vehicleCount, cycle, override);

  // 1. Интро-цена: месячный замороженный прайс; годовые «свободные месяцы» ложатся сверху.
  if (intro) {
    const netCents =
      cycle === "annual"
        ? intro.priceCents * (12 - PRICING.annualFreeMonths)
        : intro.priceCents;
    const discountCents = Math.max(0, grossCents - netCents);
    return {
      grossCents,
      discountCents,
      netCents,
      currency: PRICING.currency,
      cycle,
      appliedDiscounts: [{ source: "intro", amountCents: discountCents }],
    };
  }

  // 3. Лучшая из {ручная, купон}, без стакинга.
  const candidates: AppliedDiscount[] = [];
  if (manualDiscount) {
    candidates.push({
      source: "manual",
      amountCents: grossCents - applyDiscount(grossCents, manualDiscount),
    });
  }
  if (coupon) {
    candidates.push({
      source: "coupon",
      amountCents: grossCents - applyDiscount(grossCents, coupon),
    });
  }
  const best = candidates.reduce<AppliedDiscount | null>(
    (a, b) => (a == null || b.amountCents > a.amountCents ? b : a),
    null,
  );
  const discountCents = best?.amountCents ?? 0;

  return {
    grossCents,
    discountCents,
    netCents: Math.max(0, grossCents - discountCents),
    currency: PRICING.currency,
    cycle,
    appliedDiscounts: best && best.amountCents > 0 ? [best] : [],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Валидация купона (чистая): активность, окно дат, соответствие циклу, лимит, повтор.
// ─────────────────────────────────────────────────────────────────────────────
export type CouponError =
  | "inactive"
  | "not_started"
  | "expired"
  | "wrong_cycle"
  | "max_redemptions"
  | "already_redeemed";

export interface CouponContext {
  now: Date;
  cycle: BillingCycle;
  alreadyRedeemed: boolean;
}

export function couponValidity(
  coupon: Coupon,
  ctx: CouponContext,
): { ok: boolean; error?: CouponError } {
  const nowMs = ctx.now.getTime();
  if (!coupon.active) return { ok: false, error: "inactive" };
  if (coupon.valid_from && nowMs < new Date(coupon.valid_from).getTime()) {
    return { ok: false, error: "not_started" };
  }
  if (coupon.valid_until && nowMs >= new Date(coupon.valid_until).getTime()) {
    return { ok: false, error: "expired" };
  }
  if (coupon.applies_to !== "both" && coupon.applies_to !== ctx.cycle) {
    return { ok: false, error: "wrong_cycle" };
  }
  if (ctx.alreadyRedeemed) return { ok: false, error: "already_redeemed" };
  if (coupon.max_redemptions != null && coupon.redeemed_count >= coupon.max_redemptions) {
    return { ok: false, error: "max_redemptions" };
  }
  return { ok: true };
}

/** Скидка-спека из купона для computePrice. */
export function couponToDiscount(coupon: Coupon): DiscountSpec {
  return { kind: coupon.kind, value: coupon.value };
}
