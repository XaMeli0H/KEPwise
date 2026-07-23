"use server";
// Клиент-facing биллинг-действия орг. Валидация купона идёт server-side через service role,
// т.к. таблица coupons закрыта RLS (только платформа). Гейт: админ/владелец активной орг.
import { getSessionContext, isAdmin } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { couponValidity } from "@/lib/billing/pricing";
import type { BillingCycle, Coupon } from "@/types/database";

export interface ValidateCouponResult {
  ok: boolean;
  error?: string;
  coupon?: { code: string; kind: Coupon["kind"]; value: number };
}

export async function validateCoupon(
  code: string,
  cycle: BillingCycle = "monthly",
): Promise<ValidateCouponResult> {
  const session = await getSessionContext();
  if (!session?.organization || !isAdmin(session)) return { ok: false, error: "unauthorized" };

  const normalized = code.trim().toUpperCase();
  if (!normalized) return { ok: false, error: "invalid" };

  const admin = createAdminClient();
  const { data: coupon } = await admin
    .from("coupons")
    .select("*")
    .eq("code", normalized)
    .maybeSingle();
  if (!coupon) return { ok: false, error: "invalid" };

  const { data: redemption } = await admin
    .from("coupon_redemptions")
    .select("id")
    .eq("coupon_id", coupon.id)
    .eq("organization_id", session.organization.id)
    .maybeSingle();

  const verdict = couponValidity(coupon as Coupon, {
    now: new Date(),
    cycle,
    alreadyRedeemed: Boolean(redemption),
  });
  if (!verdict.ok) return { ok: false, error: verdict.error };

  return {
    ok: true,
    coupon: { code: coupon.code, kind: coupon.kind, value: coupon.value },
  };
}
