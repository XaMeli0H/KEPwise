// src/app/(app)/settings/billing/page.tsx — «Подписка и счёт» глазами клиента.
//
// Клиент видит ровно то же, что мы в кабинете: сколько машин посчитано, откуда
// взялась цена (включая цену, которую мы проставили этой фирме руками) и какая
// скидка применена. Скидка пилотным клиентам — аргумент в разговоре, а не наш
// секрет, поэтому она названа словами.
//
// Только чтение: менять тариф отсюда нельзя, это разговор с нами. Только админ
// компании — счёт это не то, что показывают водителю.
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn, intlLocale } from "@/lib/i18n/datetime";
import { computePrice, monthlyGrossCents, PRICING } from "@/lib/billing/pricing";
import { monthMeasure, monthOf, type VehicleDay } from "@/lib/billing/vehicle-days";
import { validUntilFromIso } from "@/lib/billing/access";
import { AppIcon } from "@/components/ui/app-icon";
import type { Subscription, SubscriptionCharge } from "@/types/database";

const STATUS_KEY: Record<string, string> = {
  trialing: "billingStatusTrialing",
  active: "billingStatusActive",
  read_only: "billingStatusReadOnly",
};
const DISCOUNT_KEY: Record<string, string> = {
  intro: "billingMyDiscountIntro",
  manual: "billingMyDiscountManual",
  coupon: "billingMyDiscountCoupon",
};

export default async function BillingPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "billing")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  // Подписка живёт на компании (127/128): у локации своей нет.
  const companyId = session.company?.id ?? session.organization.id;
  const tz = session.organization.timezone;
  const today = todayIn(tz);
  const month = monthOf(today);
  const supabase = await createClient();

  const [{ data: sub }, { data: days }, { data: charges }, { count: liveNow }] = await Promise.all([
    supabase.from("subscriptions").select("*").eq("organization_id", companyId).maybeSingle(),
    readAll<VehicleDay>((from, to) =>
      supabase
        .from("organization_vehicle_days")
        .select("day, live_count, recent_archived_count, counted")
        .eq("organization_id", companyId)
        .gte("day", `${month}-01`)
        .order("day")
        .range(from, to),
    ),
    supabase
      .from("subscription_charges")
      .select("*")
      .eq("organization_id", companyId)
      .order("charged_at", { ascending: false })
      .limit(24),
    // Машины всей компании — сервисным ключом после гарда страницы. Держатель
    // права «Подписка и счёт» может не иметь права на автопарк и состоять в одной
    // локации: RLS отдал бы ему ноль или часть парка, и «в парке сейчас» спорило
    // бы с числом в счёте (разбор стыков 15.09). Только число, без строк.
    (async () => {
      const admin = createAdminClient();
      const { data: orgs } = await admin
        .from("organizations")
        .select("id")
        .or(`id.eq.${companyId},parent_id.eq.${companyId}`);
      return admin
        .from("vehicles")
        .select("id", { count: "exact", head: true })
        .in("organization_id", (orgs ?? []).map((o) => o.id as string))
        .eq("is_archived", false);
    })(),
  ]);

  const subscription = sub as Subscription | null;
  const measure = monthMeasure((days as VehicleDay[] | null) ?? [], month, today);
  const billable = subscription?.billable_vehicle_count ?? 0;
  const override = {
    baseCents: subscription?.base_price_cents ?? null,
    perVehicleCents: subscription?.per_vehicle_price_cents ?? null,
  };
  const cycle = subscription?.billing_cycle ?? "monthly";
  const price = computePrice({
    vehicleCount: billable,
    cycle,
    override,
    intro: subscription?.intro_price_cents ? { priceCents: subscription.intro_price_cents } : undefined,
    manualDiscount:
      subscription?.manual_discount_kind && subscription.manual_discount_value
        ? { kind: subscription.manual_discount_kind, value: subscription.manual_discount_value }
        : undefined,
  });
  const annualCents = monthlyGrossCents(billable, override) * (12 - PRICING.annualFreeMonths);
  const currency = subscription?.currency ?? PRICING.currency;
  const euro = (cents: number) =>
    (cents / 100).toLocaleString(locale, { style: "currency", currency });
  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(intlLocale(locale));
  const monthName = new Date(`${month}-01T00:00:00.000Z`).toLocaleDateString(locale, {
    month: "long",
    timeZone: "UTC",
  });
  // Тариф «ab 5»: ниже минимума считаем по минимуму — об этом надо сказать, а
  // не оставлять человека гадать, почему за 3 машины цена как за 5.
  // Ноль — тоже «ниже минимума»: строкой ниже всё равно стоит «5 машин × цена».
  const belowMin = billable < PRICING.minVehicles;
  const perVehicleCents = override.perVehicleCents ?? PRICING.perVehicleCents;
  const baseCents = override.baseCents ?? PRICING.baseCents;
  const chargedVehicles = Math.max(billable, PRICING.minVehicles);
  const status = subscription?.status ?? "trialing";
  const endIso =
    status === "trialing" ? subscription?.trial_ends_at : subscription?.current_period_end;
  // «gültig bis» читается включительно: показываем последний ПОЛНЫЙ день доступа в
  // поясе компании, а не дату момента, когда запись закроется (QA 14.09, E6).
  const endDay = validUntilFromIso(endIso, tz);
  const fmtDay = (yyyyMmDd: string) =>
    new Date(`${yyyyMmDd}T00:00:00.000Z`).toLocaleDateString(intlLocale(locale), { timeZone: "UTC" });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="mb-1 text-xl font-semibold">{t(locale, "billingMyTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "billingMyDesc")}</p>
      </div>

      {/* Статус и срок */}
      {subscription && (
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{t(locale, STATUS_KEY[status] ?? "billingStatusTrialing")}</span>
          {endDay && (
            <span className="tabular-nums text-muted-foreground">
              {t(locale, "subValidUntil").replace("{date}", fmtDay(endDay))}
            </span>
          )}
        </p>
      </section>
      )}

      {/* Строки подписки нет (grandfathered-компания): считать цену по общему
          прайсу значит назвать человеку число, которого мы ему не называли. */}
      {!subscription && (
        <p className="rounded-2xl border border-warning/40 bg-warning/10 p-4 text-sm">
          {t(locale, "billingMyNoPlan")}
        </p>
      )}

      {/* Сколько машин посчитано и почему именно столько */}
      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">
          <AppIcon name="truck" className="inline size-4 -translate-y-px" />{" "}
          {t(locale, "billingMyCounted")}
        </p>
        <p className="text-2xl font-semibold tabular-nums">{billable}</p>
        <p className="text-xs text-muted-foreground">{t(locale, "billingMyHowCounted")}</p>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-muted-foreground">
          <span>
            {t(locale, "billingMyInFleetNow")}: {liveNow ?? 0}
          </span>
          {measure.measuredDays > 0 ? (
            <span>
              {t(locale, "billingMyMonthPeak").replace("{month}", monthName)}: {measure.counted}
              {" · "}
              {t(locale, "billingFactMeasured")
                .replace("{n}", String(measure.measuredDays))
                .replace("{d}", String(measure.elapsedDays))}
            </span>
          ) : (
            <span>{t(locale, "billingFactNone")}</span>
          )}
        </p>
        {belowMin && (
          <p className="text-xs text-muted-foreground">
            {t(locale, "billingMyMinVehiclesHint").replaceAll("{n}", String(PRICING.minVehicles))}
          </p>
        )}
      </section>

      {/* Цена по строчкам — только когда тариф действительно назначен */}
      {subscription && (
      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">
          <AppIcon name="euro" className="inline size-4 -translate-y-px" />{" "}
          {t(locale, "billingMyPriceTitle")}
        </p>
        <dl className="space-y-1 text-sm tabular-nums">
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t(locale, "billingMyPriceBase")}</dt>
            <dd>{euro(baseCents)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">
              {t(locale, "billingMyPricePerVehicle")
                .replace("{n}", String(chargedVehicles))
                .replace("{price}", euro(perVehicleCents))}
            </dt>
            <dd>{euro(chargedVehicles * perVehicleCents)}</dd>
          </div>
          <div className="flex justify-between gap-3 border-t border-border pt-1">
            <dt className="text-muted-foreground">{t(locale, "billingMyGross")}</dt>
            <dd>{euro(price.grossCents)}</dd>
          </div>
          {price.appliedDiscounts.map((d) => (
            <div key={d.source} className="flex justify-between gap-3 text-success">
              <dt>{t(locale, DISCOUNT_KEY[d.source] ?? "billingMyDiscountManual")}</dt>
              <dd>−{euro(d.amountCents)}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-3 border-t border-border pt-1 font-semibold">
            {/* Подписываем сумму тем циклом, по которому человек реально платит:
                у годового договора месячная цифра — не та, что в счёте. */}
            <dt>{t(locale, cycle === "annual" ? "billingMyYearTotal" : "billingMyNetMonth")}</dt>
            <dd>{euro(price.netCents)}</dd>
          </div>
        </dl>
        {cycle !== "annual" && (
          <p className="text-xs text-muted-foreground">
            {t(locale, "billingMyAnnualHint").replace("{price}", euro(annualCents))}
          </p>
        )}
      </section>
      )}

      {/* Списания */}
      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">
          <AppIcon name="file" className="inline size-4 -translate-y-px" />{" "}
          {t(locale, "billingMyChargesTitle")}
        </p>
        {((charges as SubscriptionCharge[] | null) ?? []).length === 0 ? (
          <p className="text-xs text-muted-foreground">{t(locale, "billingMyNoCharges")}</p>
        ) : (
          <ul className="space-y-1 text-sm tabular-nums">
            {((charges as SubscriptionCharge[] | null) ?? []).map((c) => (
              <li key={c.id} className="flex justify-between gap-3 border-t border-border pt-1 first:border-t-0 first:pt-0">
                <span className="text-muted-foreground">{fmtDate(c.charged_at)}</span>
                <span>{euro(c.amount_cents)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
