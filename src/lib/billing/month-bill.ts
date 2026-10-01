// Счёт за месяц по факту автопарка (01.10, решение владельца) — ЧИСТАЯ логика.
//
// Платят помесячно за максимум машин за месяц (`billMeasure`): добавил машины —
// следующий счёт больше, убрал — меньше. Ручного числа нет, годового платежа нет.
// Одна функция на всех: кабинет платформы, экран клиента и еженедельный отчёт
// считают месяц одинаково — два своих расчёта разошлись бы (урок 142).
import type { Coupon, Subscription } from "@/types/database";
import { computePrice, couponToDiscount, PRICING, type PriceBreakdown } from "./pricing";
import { validUntilFromIso } from "./access";
import { billMeasure, daysInMonth, excludedDays, monthOf, prevMonth, type BillMeasure, type VehicleDay, type VehicleDayEvent } from "./vehicle-days";

/**
 * - `prepaid` — годовой договор, оплаченный до конца месяца и позже: доживает
 *   свой срок (решение 01.10), месячного счёта нет, замер — для сведения;
 * - `free` — в месяце не было ни одного дня «Активна» (пробный период любой
 *   длины, «только чтение»): платить не за что;
 * - `noData` — дни «Активна» были, но ни одного замера (крон стоял): суммы нет,
 *   «пять машин по минимуму» было бы неправдой с подписью «к оплате»;
 * - `bill` — счёт: машины по факту, не меньше минимума.
 */
export type MonthBillState = "prepaid" | "free" | "noData" | "bill";

export interface MonthBill {
  state: MonthBillState;
  /** Машины по факту (пик учтённых дней); 0 вне `bill`. */
  vehicles: number;
  /** Машины в счёте: не меньше минимума тарифа. */
  chargedVehicles: number;
  price: PriceBreakdown | null;
}

export type BillSubscription = Pick<
  Subscription,
  | "status"
  | "annual_paid_until"
  | "base_price_cents"
  | "per_vehicle_price_cents"
  | "intro_price_cents"
  | "intro_ends_at"
  | "manual_discount_kind"
  | "manual_discount_value"
>;

/** Последний день месяца `YYYY-MM`. */
function lastDayOf(month: string): string {
  return `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
}

/**
 * Годовой договор покрывает месяц целиком: последний ПОЛНЫЙ оплаченный день (в
 * поясе компании, как «Действует до») не раньше последнего дня месяца. Срок —
 * из `annual_paid_until`, записанного один раз миграцией 213: подвижный
 * `current_period_end` после «+30» снова делал бы договор годовым (стыки 01.10),
 * а сравнение с полуночью UTC выставляло счётом последний оплаченный месяц.
 */
export function prepaidFor(sub: BillSubscription | null, month: string, tz?: string | null): boolean {
  if (!sub?.annual_paid_until) return false;
  const lastPaid = validUntilFromIso(sub.annual_paid_until, tz);
  return lastPaid !== "" && lastPaid >= lastDayOf(month);
}

/** Промокод для расчёта: старые купоны «только ежегодно» не действуют (оплата помесячная с 01.10). */
export type BillCoupon = Pick<Coupon, "kind" | "value"> & {
  applies_to?: Coupon["applies_to"];
  /** Купон выключен в справочнике — скидку больше не даёт (qa 01.10). */
  active?: boolean;
};

function usableCoupon(coupon: BillCoupon | null): BillCoupon | null {
  return coupon && coupon.applies_to !== "annual" && coupon.active !== false ? coupon : null;
}

/** Первый момент месяца `YYYY-MM` (UTC) — граница «интро действовало в этом месяце». */
function monthStartMs(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return Date.UTC(y, m - 1, 1);
}

/**
 * Последний полный оплаченный день годового договора (пояс компании) или "".
 * До него включительно месячного счёта нет; плашка «оплачено за год» держится
 * до этого дня, а не пропадает с 1-го числа месяца окончания.
 */
export function annualPaidThrough(sub: Pick<BillSubscription, "annual_paid_until"> | null, tz?: string | null): string {
  return sub?.annual_paid_until ? validUntilFromIso(sub.annual_paid_until, tz) : "";
}

/**
 * Цена при `vehicles` машинах по условиям подписки. Интро-цена — только пока не
 * истекла (`intro_ends_at`): раньше она «побеждала всё» бессрочно, и фраза
 * «добавил машины — счёт больше» на экране клиента врала (прогулка 01.10).
 * Для счёта за месяц интро проверяется по САМОМУ месяцу (`month`): действовала
 * в нём — месяц по интро-цене, даже если к дню выставления она уже кончилась.
 * Промокод действует каждый месяц, пока стоит у подписки и не выключен.
 */
export function priceFor(
  sub: BillSubscription | null,
  vehicles: number,
  coupon: BillCoupon | null,
  at: Date,
  month?: string,
): PriceBreakdown {
  const c = usableCoupon(coupon);
  const introCheck = month ? monthStartMs(month) : at.getTime();
  const introActive =
    sub?.intro_price_cents != null && (!sub.intro_ends_at || Date.parse(sub.intro_ends_at) > introCheck);
  return computePrice({
    vehicleCount: vehicles,
    cycle: "monthly",
    override: { baseCents: sub?.base_price_cents ?? null, perVehicleCents: sub?.per_vehicle_price_cents ?? null },
    intro: introActive ? { priceCents: sub!.intro_price_cents! } : undefined,
    manualDiscount:
      sub?.manual_discount_kind && sub.manual_discount_value
        ? { kind: sub.manual_discount_kind, value: sub.manual_discount_value }
        : undefined,
    coupon: c ? couponToDiscount(c as Coupon) : undefined,
  });
}

/**
 * Месяц, по которому показывать «сколько примерно в месяц»: текущий, если в
 * нём уже есть счёт, иначе итог прошлого. 1-го числа текущий месяц ещё не
 * измерен (строка замера — за вчера), и «нет данных» в шапке выглядело поломкой.
 */
export function referenceView(o: { current: MonthView; previous: MonthView }): MonthView {
  return o.current.bill.state === "bill" || o.current.bill.state === "prepaid" ? o.current : o.previous;
}

/**
 * Показывать ли прошлый месяц (одно правило для кабинета и клиента): не
 * показываем, если в нём не было ни замеров, ни дней «Активна» — фирмы тогда
 * ещё не было или она вся была на пробном.
 */
export function showPrevious(v: MonthView): boolean {
  return v.measure.billableDays > 0 || v.measure.excludedDays > 0 || v.bill.state === "prepaid";
}

/**
 * Итог месяца готов: есть замер за его последний день — или 1-е число уже
 * прошло. Строку последнего дня ночной прогон пишет 1-го в 05:00 по Берлину; до
 * этого «итог» был бы без последнего дня. Но если прогон 1-го не состоялся,
 * строки не будет НИКОГДА — и месяц нельзя было бы выставить вовсе (qa 01.10).
 * Со 2-го числа итог — по тем дням, что есть, рядом стоит «измерено n из d».
 */
export function monthFinal(v: MonthView, days: { day: string }[], today: string): boolean {
  if (days.some((d) => d.day === lastDayOf(v.month))) return true;
  const [y, m] = v.month.split("-").map(Number);
  const second = new Date(Date.UTC(y, m, 2)).toISOString().slice(0, 10);
  return today >= second;
}

/** Текущий месяц, в котором ещё не прошло ни одного измеренного дня. */
export function notMeasuredYet(v: MonthView): boolean {
  return v.measure.elapsedDays === 0 || (v.measure.measuredDays === 0 && v.bill.state === "noData");
}

export function monthBill(
  sub: BillSubscription | null,
  measure: BillMeasure,
  month: string,
  coupon: BillCoupon | null,
  at: Date,
  tz?: string | null,
): MonthBill {
  if (prepaidFor(sub, month, tz)) return { state: "prepaid", vehicles: 0, chargedVehicles: 0, price: null };
  if (measure.billableDays === 0) {
    // Ни одного учтённого дня. Бесплатно — если дни были, но не «Активна»
    // (пробный период, «только чтение»). «Нет данных» — если замеров нет при
    // активной подписке или все дни исключены: суммы не знаем, а не «ноль».
    const noData = measure.excludedDays > 0 || (measure.measuredDays === 0 && sub?.status === "active");
    return { state: noData ? "noData" : "free", vehicles: 0, chargedVehicles: 0, price: null };
  }
  const vehicles = measure.counted;
  return {
    state: "bill",
    vehicles,
    chargedVehicles: Math.max(vehicles, PRICING.minVehicles),
    price: priceFor(sub, vehicles, coupon, at, month),
  };
}

export interface MonthView {
  month: string;
  measure: BillMeasure;
  bill: MonthBill;
}

export interface BillingOverview {
  /** Текущий месяц «пока»: пик на сегодня, может вырасти до конца месяца. */
  current: MonthView;
  /** Прошлый месяц — итог, сумма к выставлению. */
  previous: MonthView;
  /** Исключённые платформой дни: день → причина. */
  excluded: Map<string, string>;
}

/**
 * Обзор счёта для кабинета и экрана клиента — один расчёт на всех. `today` —
 * сегодня в поясе компании; `days` и `events` — строки замеров и исключений
 * компании за прошлый и текущий месяц (лишние месяцы отбрасываются сами).
 */
export function billingOverview(input: {
  sub: BillSubscription | null;
  days: VehicleDay[];
  events: VehicleDayEvent[];
  coupon: BillCoupon | null;
  today: string;
  now: Date;
  /** Пояс компании: граница годового договора — как «Действует до». */
  tz?: string | null;
  /** Первый день фирмы в её поясе: дни до него — не пропуск замера. */
  since?: string | null;
}): BillingOverview {
  const excluded = excludedDays(input.events);
  const paidThrough = annualPaidThrough(input.sub, input.tz) || null;
  const view = (month: string): MonthView => {
    const measure = billMeasure(input.days, month, input.today, { excluded, since: input.since, paidThrough });
    return { month, measure, bill: monthBill(input.sub, measure, month, input.coupon, input.now, input.tz) };
  };
  const month = monthOf(input.today);
  return { current: view(month), previous: view(prevMonth(month)), excluded };
}

/**
 * Пометка месяца в примечании списания: «2026-09 · …». По ней кабинет видит,
 * что счёт за месяц уже записан, — отдельной колонки периода у списаний нет.
 */
export function chargeMonthTag(month: string): string {
  return month;
}

export function billedMonths(charges: { note: string | null; status?: string }[]): Set<string> {
  const out = new Set<string>();
  for (const c of charges) {
    // Неудачное или возвращённое списание счёт не закрывает; пометка — строго «ГГГГ-ММ · …».
    if (c.status && c.status !== "paid" && c.status !== "pending") continue;
    const m = /^(\d{4}-\d{2}) · /.exec(c.note ?? "");
    if (m) out.add(m[1]);
  }
  return out;
}
