"use client";

import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import {
  addSubscriptionCharge,
  applyCouponToOrg,
  extendAccess,
  removeCouponFromOrg,
  setVehicleDayExcluded,
} from "@/lib/actions/platform";
import { PRICING } from "@/lib/billing/pricing";
import {
  billedMonths,
  annualPaidThrough,
  billingOverview,
  chargeMonthTag,
  monthFinal,
  notMeasuredYet,
  referenceView,
  showPrevious,
  type BillCoupon,
  type BillSubscription,
  type MonthView,
} from "@/lib/billing/month-bill";
import type { VehicleDay, VehicleDayEvent } from "@/lib/billing/vehicle-days";
import { ChargesList } from "@/components/platform/charges-list";
import { Category } from "@/components/platform/category";
import { intlLocale } from "@/lib/i18n/datetime";
import { localToday } from "@/lib/i18n/local-date";
import { validUntilFromIso } from "@/lib/billing/access";
import type { DiscountKind, Subscription, SubscriptionCharge, SubscriptionStatus } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

// Блок подписки в кабинете (рестайлинг 01.10). Счёт — по факту автопарка: машины
// месяца берутся из ночного замера (максимум за месяц), ручного числа и годового
// цикла нет. Своё состояние формы держит родитель (OrgRow), одна общая кнопка
// «Сохранить» — снизу карточки. Отдельными действиями: промокод, продление,
// исключение дня замера, запись счёта за прошлый месяц.

export interface SubForm {
  status: SubscriptionStatus;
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

/** Замеры и исключения компании за прошлый и текущий месяц — основание счёта. */
export interface BillingData {
  days: VehicleDay[];
  events: VehicleDayEvent[];
  coupon: (BillCoupon & { code?: string }) | null;
  /** Сегодня в поясе компании. */
  today: string;
  /** Первый день фирмы в её поясе: дни до него — не пропуск замера. */
  since?: string | null;
  /** Пояс компании: граница годового договора — как «Действует до». */
  tz: string | null;
}

const STATUSES: SubscriptionStatus[] = ["trialing", "active", "read_only"];
const STATUS_KEY: Record<SubscriptionStatus, string> = {
  trialing: "billingStatusTrialing",
  active: "billingStatusActive",
  read_only: "billingStatusReadOnly",
};
const inputCls = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
const btnCls = "min-h-11 rounded-xl border border-border px-3 text-sm disabled:opacity-50";

/** Евро из поля → центы; пустое поле = «цены своей нет», берём общий прайс. */
export function centsFromInput(v: string): number | null {
  const n = Number(v.replace(",", "."));
  return v.trim() === "" || !Number.isFinite(n) ? null : Math.round(n * 100);
}

/** `tz` — пояс компании: даты в полях — дни доступа включительно (см. validUntilFromIso). */
export function initialSubForm(sub: Subscription | null, tz?: string | null): SubForm {
  return {
    status: sub?.status ?? "trialing",
    base: sub?.base_price_cents != null ? String(sub.base_price_cents / 100) : "",
    perVehicle: sub?.per_vehicle_price_cents != null ? String(sub.per_vehicle_price_cents / 100) : "",
    trialEnds: validUntilFromIso(sub?.trial_ends_at, tz),
    periodEnd: validUntilFromIso(sub?.current_period_end, tz),
    discKind: sub?.manual_discount_kind ?? "",
    discValue: sub?.manual_discount_value != null ? String(sub.manual_discount_value) : "",
  };
}

/**
 * Условия подписки с ещё не сохранёнными правками формы — чтобы превью цены
 * менялось сразу, как владелец вводит цену или скидку.
 */
export function formBillSub(sub: Subscription | null, form: SubForm): BillSubscription {
  return {
    status: form.status,
    annual_paid_until: sub?.annual_paid_until ?? null,
    base_price_cents: centsFromInput(form.base),
    per_vehicle_price_cents: centsFromInput(form.perVehicle),
    intro_price_cents: sub?.intro_price_cents ?? null,
    intro_ends_at: sub?.intro_ends_at ?? null,
    manual_discount_kind: form.discKind || null,
    manual_discount_value: form.discKind ? Number(form.discValue) || 0 : null,
  };
}

function Field({ label, children, wide }: { label: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 ${wide ? "sm:col-span-2" : ""}`}>
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-t border-border pt-3 first:border-t-0 first:pt-0">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      {children}
    </section>
  );
}

export function SubscriptionRow({
  orgId,
  subscription,
  charges,
  locale,
  form,
  billing = null,
  onChange,
}: {
  orgId: string;
  subscription: Subscription | null;
  charges: SubscriptionCharge[];
  locale: string;
  form: SubForm;
  billing?: BillingData | null;
  onChange: (patch: Partial<SubForm>) => void;
}) {
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const [coupon, setCoupon] = useState("");

  const sub = formBillSub(subscription, form);
  const overview = billingOverview({
    sub,
    days: billing?.days ?? [],
    events: billing?.events ?? [],
    coupon: billing?.coupon ?? null,
    today: billing?.today ?? localToday(),
    now: new Date(),
    tz: billing?.tz ?? null,
    since: billing?.since ?? null,
  });
  const today = billing?.today ?? localToday();
  const billed = billedMonths(charges);
  const prevFinal = monthFinal(overview.previous, billing?.days ?? [], today);

  const euro = (cents: number) =>
    (cents / 100).toLocaleString(locale, { style: "currency", currency: subscription?.currency ?? "EUR" });
  const fmtDate = (yyyyMmDd: string) =>
    new Date(`${yyyyMmDd}T00:00:00.000Z`).toLocaleDateString(intlLocale(locale), { timeZone: "UTC" });
  const monthName = (m: string) =>
    new Date(`${m}-01T00:00:00.000Z`).toLocaleDateString(intlLocale(locale), { month: "long", timeZone: "UTC" });
  const perVehicleCents = sub.per_vehicle_price_cents ?? PRICING.perVehicleCents;
  const baseCents = sub.base_price_cents ?? PRICING.baseCents;
  // Плашка годового договора держится до последнего оплаченного дня, а не
  // пропадает с 1-го числа месяца окончания (qa 01.10).
  const paidThrough = annualPaidThrough(subscription, billing?.tz);
  const prepaidUntil = paidThrough && paidThrough >= today ? paidThrough : "";

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) alert(tError(r.error));
    });

  // Сводка в шапке: что будет в счёте за этот месяц, если ничего не изменится.
  const summaryBill = referenceView(overview).bill;
  const summary =
    summaryBill.state === "prepaid"
      ? t("billPrepaidShort")
      : form.status === "trialing"
        ? t("billFreeShort")
        : summaryBill.price
          ? `≈ ${euro(summaryBill.price.netCents)} ${t("billPerMonth")}`
          : t("billNoDataShort");

  return (
    <Category
      icon="package"
      label={t("subSection")}
      summary={
        <span className="tabular-nums">
          {t(STATUS_KEY[form.status])}
          {!subscription && ` (${t("subNone")})`} · {summary}
        </span>
      }
    >
      <div className="space-y-3">
        {/* Статус и срок */}
        <Group title={t("subGroupStatus")}>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label={t("subStatus")} wide>
              <select value={form.status} onChange={(e) => onChange({ status: e.target.value as SubscriptionStatus })} className={inputCls}>
                {STATUSES.map((st) => (
                  <option key={st} value={st}>{t(STATUS_KEY[st])}</option>
                ))}
              </select>
            </Field>
            <Field label={<><AppIcon name="clock" className="inline size-3.5 -translate-y-px" /> {t("subPeriodEnd")}</>}>
              <DateField value={form.periodEnd} onChange={(e) => onChange({ periodEnd: e.target.value })} className={inputCls} />
            </Field>
            <Field label={t("subTrialEnds")}>
              <DateField value={form.trialEnds} onChange={(e) => onChange({ trialEnds: e.target.value })} className={inputCls} />
            </Field>
          </div>
          {form.status === "trialing" && <p className="text-xs text-muted-foreground">{t("subTrialFreeHint")}</p>}
          {prepaidUntil && (
            <p className="rounded-xl bg-muted/50 px-3 py-2 text-xs">
              {t("subAnnualPrepaid").replace("{date}", fmtDate(prepaidUntil))}
            </p>
          )}
        </Group>

        {/* Машины по факту — основание счёта, только чтение */}
        <Group title={t("subGroupFleet")}>
          <MonthLine
            view={overview.current}
            label={t("billCurrentSoFar").replace("{month}", monthName(overview.current.month))}
            euro={euro}
            fmtDate={fmtDate}
            current
          />
          {showPrevious(overview.previous) && <MonthLine
            view={overview.previous}
            label={monthName(overview.previous.month)}
            euro={euro}
            fmtDate={fmtDate}
            action={
              overview.previous.bill.state === "bill" && overview.previous.bill.price ? (
                !prevFinal ? (
                  <span className="text-xs text-muted-foreground">{t("billAwaitingLastDay")}</span>
                ) : billed.has(overview.previous.month) ? (
                  <span className="text-xs text-success">✓ {t("billCharged")}</span>
                ) : (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      run(() =>
                        addSubscriptionCharge(orgId, {
                          amountCents: overview.previous.bill.price!.netCents,
                          chargedAt: null,
                          status: "pending",
                          note: `${chargeMonthTag(overview.previous.month)} · ${overview.previous.bill.chargedVehicles} × ${euro(perVehicleCents)}`,
                        }),
                      )
                    }
                    className={btnCls}
                  >
                    {t("billRecordCharge").replace("{month}", monthName(overview.previous.month))}
                  </button>
                )
              ) : null
            }
          />}
          <p className="text-xs text-muted-foreground">{t("billPrevPriceHint")}</p>
          <DaysList
            orgId={orgId}
            days={billing?.days ?? []}
            excluded={overview.excluded}
            pending={pending}
            run={run}
            fmtDate={fmtDate}
            from={`${overview.previous.month}-01`}
          />
        </Group>

        {/* Цена этой фирмы: пусто — общий прайс. Клиент видит ровно эти числа. */}
        <Group title={t("subGroupPrice")}>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t("subBasePrice")}>
              <input type="number" min={0} step="0.01" inputMode="decimal" value={form.base} onChange={(e) => onChange({ base: e.target.value })} placeholder={String(PRICING.baseCents / 100)} className={inputCls} />
            </Field>
            <Field label={t("subPerVehiclePrice")}>
              <input type="number" min={0} step="0.01" inputMode="decimal" value={form.perVehicle} onChange={(e) => onChange({ perVehicle: e.target.value })} placeholder={String(PRICING.perVehicleCents / 100)} className={inputCls} />
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">{t("subPriceOverrideHint")}</p>
          {summaryBill.state === "bill" && (
            <p className="text-sm tabular-nums">
              {t("billFormula")
                .replace("{n}", String(summaryBill.chargedVehicles))
                .replace("{price}", euro(perVehicleCents))
                .replace("{base}", euro(baseCents))
                .replace("{sum}", euro(summaryBill.price?.grossCents ?? 0))}
            </p>
          )}
        </Group>

        {/* Скидки */}
        <Group title={t("subGroupDiscounts")}>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t("subManualDiscount")}>
              <select value={form.discKind} onChange={(e) => onChange({ discKind: e.target.value as "" | DiscountKind })} className={inputCls}>
                <option value="">—</option>
                <option value="percent">{t("couponPercent")}</option>
                <option value="fixed">{t("couponFixed")}</option>
              </select>
            </Field>
            <Field label={form.discKind === "percent" ? "%" : "¢"}>
              <input type="number" min={0} inputMode="numeric" value={form.discValue} onChange={(e) => onChange({ discValue: e.target.value })} disabled={!form.discKind} className={inputCls} />
            </Field>
          </div>
          {/* Применённый промокод видно и можно снять (qa 01.10): он входит в каждый счёт. */}
          {billing?.coupon?.code && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/40 px-3 py-2 text-sm">
              <span className="min-w-0 truncate">
                {t("subCouponApplied").replace("{code}", billing.coupon.code)}
                {billing.coupon.active === false || billing.coupon.applies_to === "annual" ? (
                  <span className="text-warning"> · {t("subCouponInactive")}</span>
                ) : null}
              </span>
              <button type="button" disabled={pending} onClick={() => run(() => removeCouponFromOrg(orgId))} className={`${btnCls} shrink-0`}>
                {t("subCouponRemove")}
              </button>
            </div>
          )}
          {/* Промокод — отдельное действие (погашение), не поле под общим сохранением */}
          <div className="flex gap-2">
            <input value={coupon} onChange={(e) => setCoupon(e.target.value)} placeholder={t("couponCode")} aria-label={t("subApplyCoupon")} className={`${inputCls} uppercase`} />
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
              className={`${btnCls} shrink-0`}
            >
              {t("subApplyCoupon")}
            </button>
          </div>
        </Group>

        {/* Доступ — быстрые пресеты (ставят active + наращивают срок) */}
        <Group title={t("subExtendAccess")}>
          <div className="flex gap-2">
            {[30, 90, 365].map((d) => (
              <button key={d} type="button" disabled={pending} onClick={() => run(() => extendAccess(orgId, d))} className={`${btnCls} flex-1`}>
                +{d}
              </button>
            ))}
          </div>
        </Group>

        <ChargesList orgId={orgId} charges={charges} locale={locale} />
      </div>
    </Category>
  );
}

// Строка месяца: машины по факту → сумма, или почему суммы нет.
function MonthLine({
  view,
  label,
  euro,
  fmtDate,
  action,
  current = false,
}: {
  view: MonthView;
  label: string;
  euro: (cents: number) => string;
  fmtDate: (d: string) => string;
  action?: React.ReactNode;
  /** Текущий месяц: сумма «≈», а без замеров — «ещё не измерено», не «нет данных». */
  current?: boolean;
}) {
  const { t } = useI18n();
  const { measure, bill } = view;
  const right =
    current && notMeasuredYet(view)
      ? "—"
      : bill.state === "bill"
      ? `${bill.vehicles} → ${current ? "≈ " : ""}${euro(bill.price?.netCents ?? 0)}`
      : bill.state === "prepaid"
        ? t("billPrepaidShort")
        : bill.state === "free"
          ? t("billFreeShort")
          : t("billNoDataShort");
  return (
    <div className="space-y-1 rounded-xl bg-muted/40 px-3 py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm first-letter:uppercase">{label}</span>
        <span className="text-sm font-semibold tabular-nums">{right}</span>
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {measure.measuredDays > 0
          ? t("billingFactMeasured").replace("{n}", String(measure.measuredDays)).replace("{d}", String(measure.elapsedDays))
          : t("billingFactNone")}
        {measure.peakDay && bill.state === "bill" && ` · ${t("billingFactPeakOn").replace("{date}", fmtDate(measure.peakDay))}`}
        {measure.excludedDays > 0 && ` · ${t("billDaysExcludedCount").replace("{n}", String(measure.excludedDays))}`}
      </p>
      {action}
    </div>
  );
}

// Дни замера: ошибочный импорт или дубль исключаются из счёта с причиной.
// Свёрнуто: нужно, только когда пик месяца вызывает вопрос.
function DaysList({
  orgId,
  days,
  excluded,
  pending,
  run,
  fmtDate,
  from,
}: {
  orgId: string;
  days: VehicleDay[];
  excluded: Map<string, string>;
  pending: boolean;
  run: (fn: () => Promise<{ ok: boolean; error?: string }>) => void;
  fmtDate: (d: string) => string;
  from: string;
}) {
  const { t } = useI18n();
  const list = days.filter((d) => d.day >= from).sort((a, b) => b.day.localeCompare(a.day));
  if (list.length === 0) return null;
  return (
    <details className="rounded-xl border border-border px-3 py-2">
      <summary className="cursor-pointer text-sm">{t("billDaysTitle").replace("{n}", String(list.length))}</summary>
      <p className="mt-1 text-xs text-muted-foreground">{t("billDaysHint")}</p>
      <ul className="mt-2 divide-y divide-border">
        {list.map((d) => {
          const reason = excluded.get(d.day);
          return (
            <li key={d.day} className="flex items-center gap-2 py-1.5 text-sm">
              <span className="w-24 shrink-0 tabular-nums">{fmtDate(d.day)}</span>
              <span className="w-10 shrink-0 text-right font-semibold tabular-nums">{d.counted}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {reason != null
                  ? t("billDayExcluded").replace("{reason}", reason)
                  : d.billable === false
                    ? t("billDayNotBillable")
                    : ""}
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  if (reason != null) {
                    run(() => setVehicleDayExcluded(orgId, d.day, false, ""));
                    return;
                  }
                  const why = prompt(t("billDayReasonPrompt"));
                  if (why == null) return;
                  run(() => setVehicleDayExcluded(orgId, d.day, true, why));
                }}
                className="min-h-9 shrink-0 rounded-lg border border-border px-2 text-xs disabled:opacity-50"
              >
                {reason != null ? t("billDayInclude") : t("billDayExclude")}
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
