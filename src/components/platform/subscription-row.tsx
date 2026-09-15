"use client";

import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { applyCouponToOrg, extendAccess } from "@/lib/actions/platform";
import { computePrice, PRICING } from "@/lib/billing/pricing";
import { ChargesList } from "@/components/platform/charges-list";
import { Category } from "@/components/platform/category";
import { intlLocale } from "@/lib/i18n/datetime";
import { validUntilFromIso } from "@/lib/billing/access";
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
  /** Цена этой фирмы в евро; пусто — общий прайс из pricing.ts. */
  base: string;
  perVehicle: string;
  /** Последний полный день триала, yyyy-mm-dd (включительно, пояс компании). */
  trialEnds: string;
  /** «Действует до» — последний полный день оплаченного периода (включительно). */
  periodEnd: string;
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

/** Евро из поля → центы; пустое поле = «цены своей нет», берём общий прайс. */
export function centsFromInput(v: string): number | null {
  const n = Number(v.replace(",", "."));
  return v.trim() === "" || !Number.isFinite(n) ? null : Math.round(n * 100);
}
/** Снимок цены фирмы для computePrice; null-поля прайс не перекрывают. */
export function priceOverride(form: SubForm) {
  return { baseCents: centsFromInput(form.base), perVehicleCents: centsFromInput(form.perVehicle) };
}
/** `tz` — пояс компании: даты в полях — дни доступа включительно (см. validUntilFromIso). */
export function initialSubForm(sub: Subscription | null, tz?: string | null): SubForm {
  return {
    status: sub?.status ?? "trialing",
    cycle: sub?.billing_cycle ?? "monthly",
    vehicles: String(sub?.billable_vehicle_count ?? 5),
    base: sub?.base_price_cents != null ? String(sub.base_price_cents / 100) : "",
    perVehicle: sub?.per_vehicle_price_cents != null ? String(sub.per_vehicle_price_cents / 100) : "",
    trialEnds: validUntilFromIso(sub?.trial_ends_at, tz),
    periodEnd: validUntilFromIso(sub?.current_period_end, tz),
    discKind: sub?.manual_discount_kind ?? "",
    discValue: sub?.manual_discount_value != null ? String(sub.manual_discount_value) : "",
  };
}

/** Замер парка за текущий месяц (142) — основание для счёта, не сам счёт. */
export interface FactMeasure {
  counted: number;
  measuredDays: number;
  elapsedDays: number;
  peakDay: string | null;
}

export function SubscriptionRow({
  orgId,
  subscription,
  charges,
  locale,
  form,
  fact = null,
  onChange,
}: {
  orgId: string;
  subscription: Subscription | null;
  charges: SubscriptionCharge[];
  locale: string;
  form: SubForm;
  /** Сколько машин намерено за месяц; null — замеров ещё нет. */
  fact?: FactMeasure | null;
  onChange: (patch: Partial<SubForm>) => void;
}) {
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const [coupon, setCoupon] = useState("");

  const price = computePrice({
    vehicleCount: Number(form.vehicles) || 0,
    cycle: form.cycle,
    override: priceOverride(form),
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
  const fmtDate = (yyyyMmDd: string) =>
    new Date(`${yyyyMmDd}T00:00:00.000Z`).toLocaleDateString(intlLocale(locale), { timeZone: "UTC" });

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

        {/* Оплачиваемые машины + сколько их намерено по факту (142) */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted-foreground"><AppIcon name="truck" className="inline size-3.5 -translate-y-px" /> {t("subBillableVehicles")}</label>
          <input type="number" min={0} value={form.vehicles} onChange={(e) => onChange({ vehicles: e.target.value })} className={`${inputCls} w-20`} />
        </div>
        {/* Замер — подсказка, а не счёт: в подписку число переносит человек.
            Один мусорный день не должен сам по себе стоить клиенту месяца. */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">{t("billingFactMonth")}</span>
          {fact && fact.measuredDays > 0 ? (
            <>
              <span
                className={`tabular-nums font-semibold ${
                  fact.counted > (Number(form.vehicles) || 0) ? "text-warning" : ""
                }`}
              >
                {fact.counted}
              </span>
              <span className="text-muted-foreground">
                {t("billingFactMeasured")
                  .replace("{n}", String(fact.measuredDays))
                  .replace("{d}", String(fact.elapsedDays))}
                {fact.peakDay && ` · ${t("billingFactPeakOn").replace("{date}", fmtDate(fact.peakDay))}`}
              </span>
              <button
                type="button"
                disabled={fact.counted === (Number(form.vehicles) || 0)}
                onClick={() => onChange({ vehicles: String(fact.counted) })}
                className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-40"
              >
                {t("billingFactPull")}
              </button>
            </>
          ) : (
            <span className="text-muted-foreground">{t("billingFactNone")}</span>
          )}
        </div>

        {/* Цена этой фирмы: пусто — общий прайс. Клиент видит ровно эти числа
            у себя в «Подписке и счёте», поэтому руками сюда пишем то, о чём
            договорились вслух. */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted-foreground">{t("subBasePrice")}</label>
          <input
            type="number"
            min={0}
            step="0.01"
            value={form.base}
            onChange={(e) => onChange({ base: e.target.value })}
            placeholder={String(PRICING.baseCents / 100)}
            className={`${inputCls} w-24`}
          />
          <label className="text-xs text-muted-foreground">{t("subPerVehiclePrice")}</label>
          <input
            type="number"
            min={0}
            step="0.01"
            value={form.perVehicle}
            onChange={(e) => onChange({ perVehicle: e.target.value })}
            placeholder={String(PRICING.perVehicleCents / 100)}
            className={`${inputCls} w-24`}
          />
          <span className="text-xs text-muted-foreground">{t("subPriceOverrideHint")}</span>
        </div>

        {/* Действует до (оплаченный период) */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium text-muted-foreground"><AppIcon name="clock" className="inline size-3.5 -translate-y-px" /> {t("subPeriodEnd")}</label>
          <input type="date" value={form.periodEnd} onChange={(e) => onChange({ periodEnd: e.target.value })} className={inputCls} />
        </div>

        {/* Конец пробного периода. Отсрочки нет с 24.07 (billing-simplify):
            колонка grace_ends_at осталась в базе, но ничего не отсрочивает. */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted-foreground">{t("subTrialEnds")}</label>
          <input type="date" value={form.trialEnds} onChange={(e) => onChange({ trialEnds: e.target.value })} className={inputCls} />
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
                if (!r.ok) alert(tError(r.error));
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
                  if (!r.ok) alert(tError(r.error));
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
