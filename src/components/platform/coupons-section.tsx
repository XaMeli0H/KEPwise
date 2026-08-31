"use client";

import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { createCoupon, expireCoupon } from "@/lib/actions/platform";
import type { Coupon, DiscountKind } from "@/types/database";

const inputCls = "min-h-9 w-full rounded-lg border border-border bg-card px-2 text-sm";

// Строка формы: подпись слева, поле справа — чтобы каждый термин был понятен.
function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">
        {label}
        {hint && <span className="ml-1 font-normal opacity-70">· {hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function CouponsSection({ coupons, locale }: { coupons: Coupon[]; locale: string }) {
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<DiscountKind>("percent");
  const [value, setValue] = useState("");
  const [appliesTo, setAppliesTo] = useState<"monthly" | "annual" | "both">("both");
  const [maxRed, setMaxRed] = useState("");
  const [validUntil, setValidUntil] = useState("");

  const euro = (cents: number, cur: string) =>
    (cents / 100).toLocaleString(locale, { style: "currency", currency: cur });
  const fmtValue = (c: Coupon) => (c.kind === "percent" ? `${c.value}%` : euro(c.value, c.currency));

  return (
    <details className="rounded-2xl bg-card p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-medium">
        <AppIcon name="sparkles" className="inline size-4 -translate-y-px" /> {t("couponsSection")}
      </summary>

      {/* Что это такое — простыми словами */}
      <p className="mt-2 text-xs text-muted-foreground">{t("promoIntro")}</p>

      {/* Создание промокода — поля с понятными подписями */}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Field label={t("couponCode")} hint="SOMMER20">
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="SOMMER20" className={`${inputCls} uppercase`} />
        </Field>
        <Field label={t("couponKindLabel")}>
          <select value={kind} onChange={(e) => setKind(e.target.value as DiscountKind)} className={inputCls}>
            <option value="percent">{t("couponPercent")} (%)</option>
            <option value="fixed">{t("couponFixed")} (€)</option>
          </select>
        </Field>
        <Field label={t("couponValueLabel")} hint={kind === "percent" ? "%" : "€"}>
          <input type="number" min={0} step={kind === "percent" ? 1 : 0.01} value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === "percent" ? "20" : "10"} className={inputCls} />
        </Field>
        <Field label={t("couponAppliesLabel")}>
          <select value={appliesTo} onChange={(e) => setAppliesTo(e.target.value as "monthly" | "annual" | "both")} className={inputCls}>
            <option value="both">{t("couponAppliesBoth")}</option>
            <option value="monthly">{t("subCycleMonthly")}</option>
            <option value="annual">{t("subCycleAnnual")}</option>
          </select>
        </Field>
        <Field label={t("couponMaxRedemptions")} hint="∞">
          <input type="number" min={0} value={maxRed} onChange={(e) => setMaxRed(e.target.value)} placeholder="∞" className={inputCls} />
        </Field>
        <Field label={t("couponExpiry")} hint="∞">
          <input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className={inputCls} />
        </Field>
      </div>

      <button
        type="button"
        disabled={pending || !code.trim() || !value}
        onClick={() =>
          start(async () => {
            // Для фиксированной скидки админ вводит ЕВРО — переводим в центы.
            const raw = Number(value) || 0;
            const val = kind === "fixed" ? Math.round(raw * 100) : Math.round(raw);
            const r = await createCoupon({
              code,
              kind,
              value: val,
              appliesTo,
              maxRedemptions: maxRed ? Number(maxRed) : null,
              validUntil: validUntil ? new Date(`${validUntil}T23:59:59.000Z`).toISOString() : null,
            });
            if (!r.ok) alert(tError(r.error));
            else {
              setCode("");
              setValue("");
              setMaxRed("");
              setValidUntil("");
            }
          })
        }
        className="mt-3 min-h-10 w-full rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("couponCreate")}
      </button>

      {/* Список промокодов */}
      {coupons.length > 0 && (
        <ul className="mt-4 space-y-1.5 border-t border-border pt-3 text-xs">
          {coupons.map((c) => (
            <li key={c.id} className={`flex items-center justify-between gap-2 ${c.active ? "" : "opacity-50"}`}>
              <span className="truncate">
                <span className="font-mono font-semibold">{c.code}</span> · {fmtValue(c)} ·{" "}
                {c.applies_to === "both" ? t("couponAppliesBoth") : c.applies_to === "monthly" ? t("subCycleMonthly") : t("subCycleAnnual")}
                {" · "}
                {c.redeemed_count}
                {c.max_redemptions != null ? `/${c.max_redemptions}` : ""}
              </span>
              {c.active && (
                <button type="button" disabled={pending} onClick={() => start(() => expireCoupon(c.id))} className="shrink-0 text-danger hover:underline disabled:opacity-50">
                  {t("couponExpire")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
