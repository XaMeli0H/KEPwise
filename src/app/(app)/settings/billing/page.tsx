// src/app/(app)/settings/billing/page.tsx — «Подписка и счёт» глазами клиента.
//
// Клиент видит ровно то же, что мы в кабинете: счёт по факту автопарка (01.10) —
// за прошлый месяц итогом, за текущий «пока», день пика и сколько дней измерено,
// откуда взялась цена (включая цену, которую мы проставили этой фирме руками) и
// какая скидка применена. Скидка пилотным клиентам — аргумент в разговоре, а не наш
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
import { PRICING } from "@/lib/billing/pricing";
import { monthOf, prevMonth, type VehicleDay, type VehicleDayEvent } from "@/lib/billing/vehicle-days";
import { annualPaidThrough, billingOverview, notMeasuredYet, priceFor, showPrevious, type MonthView } from "@/lib/billing/month-bill";
import { validUntilFromIso } from "@/lib/billing/access";
import { AppIcon } from "@/components/ui/app-icon";
import type { Subscription, SubscriptionCharge } from "@/types/database";

const STATUS_KEY: Record<string, string> = {
  trialing: "billingStatusTrialing",
  active: "billingStatusActive",
  read_only: "billingStatusReadOnly",
};
const CHARGE_STATUS_KEY: Record<string, string> = {
  pending: "chargeStatusPending",
  refunded: "chargeStatusRefunded",
  failed: "chargeStatusFailed",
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

  const [{ data: sub }, { data: days }, { data: events }, { data: charges }, { count: liveNow }, { data: companyRow }] = await Promise.all([
    supabase.from("subscriptions").select("*").eq("organization_id", companyId).maybeSingle(),
    // Прошлый и текущий месяц: прошлый — итог счёта, текущий — «пока».
    readAll<VehicleDay>((from, to) =>
      supabase
        .from("organization_vehicle_days")
        .select("day, live_count, recent_archived_count, counted, billable")
        .eq("organization_id", companyId)
        .gte("day", `${prevMonth(month)}-01`)
        .order("day")
        .range(from, to),
    ),
    // Исключённые платформой дни (213): клиент видит, какие и почему.
    readAll<VehicleDayEvent>((from, to) =>
      supabase
        .from("organization_vehicle_day_events")
        .select("day, action, reason, created_at")
        .eq("organization_id", companyId)
        .gte("day", `${prevMonth(month)}-01`)
        .order("created_at")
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
    // Когда фирма появилась: дни до этого — не пропуск замера (qa 01.10).
    createAdminClient().from("organizations").select("created_at").eq("id", companyId).maybeSingle(),
  ]);

  const subscription = sub as Subscription | null;
  // Промокод подписки — сервисным ключом: справочник купонов клиенту не открыт,
  // а скидка в счёте должна совпасть с кабинетом.
  const coupon = subscription?.coupon_id
    ? ((await createAdminClient().from("coupons").select("kind, value, applies_to, active").eq("id", subscription.coupon_id).maybeSingle()).data ?? null)
    : null;
  const now = new Date();
  const overview = billingOverview({
    sub: subscription,
    days: (days as VehicleDay[] | null) ?? [],
    events: (events as VehicleDayEvent[] | null) ?? [],
    coupon,
    today,
    now,
    tz,
    // Первый день фирмы: дни до него — не пропуск замера (qa 01.10).
    since: companyRow?.created_at ? todayIn(tz, new Date(companyRow.created_at as string)) : null,
  });
  const fleetNow = liveNow ?? 0;
  // Цена при сегодняшнем парке — для пробного периода («потом ≈ X €») и разбивки цены.
  const projection = priceFor(subscription, fleetNow, coupon, now);
  const currency = subscription?.currency ?? PRICING.currency;
  const euro = (cents: number) =>
    (cents / 100).toLocaleString(locale, { style: "currency", currency });
  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(intlLocale(locale));
  const fmtDay = (yyyyMmDd: string) =>
    new Date(`${yyyyMmDd}T00:00:00.000Z`).toLocaleDateString(intlLocale(locale), { timeZone: "UTC" });
  const monthName = (m: string) =>
    new Date(`${m}-01T00:00:00.000Z`).toLocaleDateString(intlLocale(locale), { month: "long", timeZone: "UTC" });
  const perVehicleCents = subscription?.per_vehicle_price_cents ?? PRICING.perVehicleCents;
  const baseCents = subscription?.base_price_cents ?? PRICING.baseCents;
  const chargedNow = Math.max(fleetNow, PRICING.minVehicles);
  const status = subscription?.status ?? "trialing";
  const endIso =
    status === "trialing" ? subscription?.trial_ends_at : subscription?.current_period_end;
  // Годовой договор: плашка держится до последнего оплаченного дня включительно.
  const paidThrough = annualPaidThrough(subscription, tz);
  const annualDay = paidThrough && paidThrough >= today ? paidThrough : "";
  // «gültig bis» читается включительно: показываем последний ПОЛНЫЙ день доступа в
  // поясе компании, а не дату момента, когда запись закроется (QA 14.09, E6).
  const endDay = validUntilFromIso(endIso, tz);
  const prepaid = overview.current.bill.state === "prepaid" || Boolean(annualDay);
  const excludedList = [...overview.excluded].sort(([a], [b]) => a.localeCompare(b));

  const monthRow = (view: MonthView, label: string, soFar: boolean) => {
    const { bill, measure } = view;
    return (
      <div className="space-y-0.5 rounded-xl bg-muted/40 px-3 py-2">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="first-letter:uppercase">{label}</span>
          <span className="font-semibold tabular-nums">
            {soFar && notMeasuredYet(view)
              ? "—"
              : bill.state === "bill"
              ? `${t(locale, "billVehiclesN").replace("{n}", String(bill.vehicles))} → ${soFar ? "≈ " : ""}${euro(bill.price?.netCents ?? 0)}`
              : bill.state === "prepaid"
                ? t(locale, "billPrepaidShort")
                : bill.state === "free"
                  ? t(locale, "billFreeShort")
                  : t(locale, "billNoDataShort")}
          </span>
        </div>
        <p className="text-xs tabular-nums text-muted-foreground">
          {measure.measuredDays > 0
            ? t(locale, "billingFactMeasured")
                .replace("{n}", String(measure.measuredDays))
                .replace("{d}", String(measure.elapsedDays))
            : t(locale, "billingFactNone")}
          {measure.peakDay && bill.state === "bill" &&
            ` · ${t(locale, "billingFactPeakOn").replace("{date}", fmtDay(measure.peakDay))}`}
        </p>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="mb-1 text-xl font-semibold">{t(locale, "billingMyTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "billingMyDesc")}</p>
      </div>

      {/* Статус и срок */}
      {subscription && (
      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{t(locale, STATUS_KEY[status] ?? "billingStatusTrialing")}</span>
          {endDay && (
            <span className="tabular-nums text-muted-foreground">
              {t(locale, "subValidUntil").replace("{date}", fmtDay(endDay))}
            </span>
          )}
        </p>
        {/* Бесплатный период (пробный любой длины): сколько будет потом — при
            сегодняшнем парке, чтобы конец периода не стал сюрпризом. */}
        {/* Только пока срок не прошёл: ночью после последнего дня статус ещё
            «пробный», а запись уже закрыта (qa 01.10). */}
        {status === "trialing" && endDay && endDay >= today && (
          <p className="rounded-xl border border-success/40 bg-success/10 px-3 py-2 text-sm">
            {t(locale, fleetNow < PRICING.minVehicles ? "billMyFreePeriodMin" : "billMyFreePeriod")
              .replace("{date}", fmtDay(endDay))
              .replace("{n}", String(fleetNow))
              .replace("{min}", String(PRICING.minVehicles))
              .replace("{sum}", euro(projection.netCents))}
          </p>
        )}
        {prepaid && annualDay && (
          <p className="rounded-xl bg-muted/50 px-3 py-2 text-sm">
            {t(locale, "billMyAnnualPrepaid").replace("{date}", fmtDay(annualDay))}
          </p>
        )}
      </section>
      )}

      {/* Строки подписки нет (grandfathered-компания): считать цену по общему
          прайсу значит назвать человеку число, которого мы ему не называли. */}
      {!subscription && (
        <p className="rounded-2xl border border-warning/40 bg-warning/10 p-4 text-sm">
          {t(locale, "billingMyNoPlan")}
        </p>
      )}

      {/* Счёт по автопарку: прошлый месяц — итог, этот — пока */}
      {subscription && (
      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">
          <AppIcon name="truck" className="inline size-4 -translate-y-px" />{" "}
          {t(locale, "billMyFleetTitle")}
        </p>
        {/* Прошлый месяц без единого замера (фирмы тогда ещё не было) — не показываем. */}
        {showPrevious(overview.previous) &&
          monthRow(overview.previous, t(locale, "billMyMonthBill").replace("{month}", monthName(overview.previous.month)), false)}
        {monthRow(overview.current, t(locale, "billCurrentSoFar").replace("{month}", monthName(overview.current.month)), true)}
        <p className="text-xs tabular-nums text-muted-foreground">
          {t(locale, "billingMyInFleetNow")}: {fleetNow}
        </p>
        <p className="text-xs text-muted-foreground">{t(locale, "billingMyHowCounted")}</p>
        {excludedList.length > 0 && (
          <div className="text-xs text-muted-foreground">
            <p>{t(locale, "billMyExcludedTitle")}</p>
            <ul className="mt-0.5 space-y-0.5">
              {excludedList.map(([day, reason]) => (
                <li key={day} className="tabular-nums">{fmtDay(day)} — {reason}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {t(locale, "billingMyMinVehiclesHint").replaceAll("{n}", String(PRICING.minVehicles))}
        </p>
      </section>
      )}

      {/* Цена по строчкам — при сегодняшнем парке, только когда тариф назначен */}
      {subscription && !prepaid && (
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
                .replace("{n}", String(chargedNow))
                .replace("{price}", euro(perVehicleCents))}
            </dt>
            <dd>{euro(chargedNow * perVehicleCents)}</dd>
          </div>
          <div className="flex justify-between gap-3 border-t border-border pt-1">
            <dt className="text-muted-foreground">{t(locale, "billingMyGross")}</dt>
            <dd>{euro(projection.grossCents)}</dd>
          </div>
          {projection.appliedDiscounts.map((d) => (
            <div key={d.source} className="flex justify-between gap-3 text-success">
              <dt>{t(locale, DISCOUNT_KEY[d.source] ?? "billingMyDiscountManual")}</dt>
              <dd>−{euro(d.amountCents)}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-3 border-t border-border pt-1 font-semibold">
            <dt>{t(locale, "billingMyNetMonth")}</dt>
            <dd>≈ {euro(projection.netCents)}</dd>
          </div>
        </dl>
        <p className="text-xs text-muted-foreground">
          {t(locale, fleetNow < PRICING.minVehicles ? "billMyPriceNowHintMin" : "billMyPriceNowHint")
            .replace("{n}", String(fleetNow))
            .replace("{min}", String(PRICING.minVehicles))}
        </p>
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
                <span>
                  {/* Неоплаченное подписано словами: «ожидает» в «Списаниях» иначе
                      читалось как уже списанные деньги (qa 01.10). */}
                  {c.status !== "paid" && (
                    <span className="mr-2 text-xs text-warning">{t(locale, CHARGE_STATUS_KEY[c.status] ?? "chargeStatusPending")}</span>
                  )}
                  {euro(c.amount_cents)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
