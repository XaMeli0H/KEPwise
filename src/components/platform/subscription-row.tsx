"use client";

import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { applyCouponToOrg, extendAccess } from "@/lib/actions/platform";
import { computePrice } from "@/lib/billing/pricing";
import { ChargesList } from "@/components/platform/charges-list";
import { Category } from "@/components/platform/category";
import type {
  BillingCycle,
  DiscountKind,
  Subscription,
  SubscriptionCharge,
  SubscriptionStatus,
} from "@/types/database";

// Контролируемый блок подписки: своё состояние держит родитель (OrgRow), одна общая
// кнопка «Сохранить» — снизу карточки. Здесь только поля + превью цены. Отдельным
// действием остаётся применение промокода (это не «поле», а погашение).

export interface SubForm {
  status: SubscriptionStatus;
  cycle: BillingCycle;
  vehicles: string;
  trialEnds: string; // yyyy-mm-dd
  graceEnds: string;
  periodEnd: string; // «Действует до» (current_period_end)
  discKind: "" | DiscountKind;
  discValue: string;
}

const STATUSES: SubscriptionStatus[] = ["trialing", "active", "read_only"];
const STATUS_KEY: Record<SubscriptionStatus, string> = {
  trialing: "billingStatusTrialing",
  active: "billingStatusActive",
  read_only: "billingStatusReadOnly",
};
const inputCls = "min-h-9 rounded-lg border border-border bg-card px-2 text-sm";

export function toDateInput(iso: string | null | undefined): string {
  return iso ? iso.slice(0, 10) : "";
}
export function fromDateInput(v: string): string | null {
  return v ? new Date(`${v}T00:00:00.000Z`).toISOString() : null;
}
export function initialSubForm(sub: Subscription | null): SubForm {
  return {
    status: sub?.status ?? "trialing",
    cycle: sub?.billing_cycle ?? "monthly",
    vehicles: String(sub?.billable_vehicle_count ?? 5),
    trialEnds: toDateInput(sub?.trial_ends_at),
    graceEnds: toDateInput(sub?.grace_ends_at),
    periodEnd: toDateInput(sub?.current_period_end),
    discKind: sub?.manual_discount_kind ?? "",
    discValue: sub?.manual_discount_value != null ? String(sub.manual_discount_value) : "",
  };
}

export function SubscriptionRow({
  orgId,
  subscription,
  charges,
  locale,
  form,
  onChange,
}: {
  orgId: string;
  subscription: Subscription | null;
  charges: SubscriptionCharge[];
  locale: string;
  form: SubForm;
  onChange: (patch: Partial<SubForm>) => void;
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [coupon, setCoupon] = useState("");

  const price = computePrice({
    vehicleCount: Number(form.vehicles) || 0,
    cycle: form.cycle,
    manualDiscount:
      form.discKind && form.discValue
        ? { kind: form.discKind, value: Number(form.discValue) || 0 }
        : undefined,
    intro: subscription?.intro_price_cents ? { priceCents: subscription.intro_price_cents } : undefined,
  });
  const euro = (cents: number) =>
    (cents / 100).toLocaleString(locale, {
      style: "currency",
      currency: subscription?.currency ?? "EUR",
    });
  const fmtDate = (yyyyMmDd: string) => new Date(`${yyyyMmDd}T00:00:00.000Z`).toLocaleDateString(locale);

  return (
    <Category
      icon="package"
      label={t("subSection")}
      summary={
        <span className="tabular-nums">
          {t(STATUS_KEY[form.status])}
          {!subscription && ` (${t("subNone")})`} · {euro(price.netCents)}
          {price.discountCents > 0 && <span className="text-success"> −{euro(price.discountCents)}</span>}
          {(() => {
            const endDate =
              form.status === "trialing" ? form.trialEnds : form.status === "active" ? form.periodEnd : "";
            return endDate ? <> · {t("subValidUntil").replace("{date}", fmtDate(endDate))}</> : null;
          })()}
        </span>
      }
    >
      <div className="space-y-2">
        {/* Статус + цикл */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted-foreground">{t("subStatus")}</label>
          <select value={form.status} onChange={(e) => onChange({ status: e.target.value as SubscriptionStatus })} className={inputCls}>
            {STATUSES.map((st) => (
              <option key={st} value={st}>
                {t(STATUS_KEY[st])}
              </option>
            ))}
          </select>
          <label className="ml-2 text-xs text-muted-foreground">{t("subCycle")}</label>
          <select value={form.cycle} onChange={(e) => onChange({ cycle: e.target.value as BillingCycle })} className={inputCls}>
            <option value="monthly">{t("subCycleMonthly")}</option>
            <option value="annual">{t("subCycleAnnual")}</option>
          </select>
        </div>

        {/* Оплачиваемые машины */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted-foreground"><AppIcon name="truck" className="inline size-3.5 -translate-y-px" /> {t("subBillableVehicles")}</label>
          <input type="number" min={0} value={form.vehicles} onChange={(e) => onChange({ vehicles: e.target.value })} className={`${inputCls} w-20`} />
        </div>

        {/* Действует до (оплаченный период) */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium text-muted-foreground"><AppIcon name="clock" className="inline size-3.5 -translate-y-px" /> {t("subPeriodEnd")}</label>
          <input type="date" value={form.periodEnd} onChange={(e) => onChange({ periodEnd: e.target.value })} className={inputCls} />
        </div>

        {/* Даты: пробный / отсрочка */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted-foreground">{t("subTrialEnds")}</label>
          <input type="date" value={form.trialEnds} onChange={(e) => onChange({ trialEnds: e.target.value })} className={inputCls} />
          <label className="text-xs text-muted-foreground">{t("subGraceEnds")}</label>
          <input type="date" value={form.graceEnds} onChange={(e) => onChange({ graceEnds: e.target.value })} className={inputCls} />
        </div>

        {/* Ручная скидка */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted-foreground">{t("subManualDiscount")}</label>
          <select value={form.discKind} onChange={(e) => onChange({ discKind: e.target.value as "" | DiscountKind })} className={inputCls}>
            <option value="">—</option>
            <option value="percent">{t("couponPercent")}</option>
            <option value="fixed">{t("couponFixed")}</option>
          </select>
          <input
            type="number"
            min={0}
            value={form.discValue}
            onChange={(e) => onChange({ discValue: e.target.value })}
            placeholder={form.discKind === "percent" ? "%" : "¢"}
            className={`${inputCls} w-20`}
            disabled={!form.discKind}
          />
        </div>

        {/* Применить промокод — отдельное действие (не «поле», не под общим сохранением) */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted-foreground">{t("subApplyCoupon")}</label>
          <input value={coupon} onChange={(e) => setCoupon(e.target.value)} placeholder={t("couponCode")} className={`${inputCls} w-28 uppercase`} />
          <button
            type="button"
            disabled={pending || !coupon.trim()}
            onClick={() =>
              start(async () => {
                const r = await applyCouponToOrg(orgId, coupon);
                if (!r.ok) alert(t(r.error ?? "error"));
                else setCoupon("");
              })
            }
            className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
          >
            {t("subApplyCoupon")}
          </button>
        </div>

        {/* Продлить/выдать доступ — быстрые пресеты (ставят active + наращивают срок) */}
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
          <label className="text-xs text-muted-foreground">{t("subExtendAccess")}</label>
          {[30, 90, 365].map((d) => (
            <button
              key={d}
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await extendAccess(orgId, d);
                  if (!r.ok) alert(t(r.error ?? "error"));
                })
              }
              className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
            >
              +{d}
            </button>
          ))}
        </div>

        {/* История списаний */}
        <ChargesList orgId={orgId} charges={charges} locale={locale} />
      </div>
    </Category>
  );
}
