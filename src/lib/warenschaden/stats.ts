import type { WarenschadenClaim, WarenschadenFault, WarenschadenMonth } from "@/types/database";
import { isWorkingDay } from "@/lib/scheduling/working-days";

type Sum = { count: number; amount: number };
type ByStatusKey = "open" | "found" | "lost" | "rejected";

export type MonthSummary = {
  month: string;
  total: Sum;
  byStatus: Record<ByStatusKey, Sum>;
  noPrior: Sum;
  expectedCount: number;
  /** Строка «ещё в поиске»: требования месяца, по которым итога нет. */
  stillOpenCount: number;
  company: number;
  driver: number;
  byDriver: {
    driverId: string | null;
    count: number;
    amount: number;
    company: number;
    driver: number;
    byFault: Record<WarenschadenFault, number>;
  }[];
  byTour: { tour: string; count: number; amount: number }[];
};

export const monthOf = (receivedOn: string): string => receivedOn.slice(0, 7);

/** Центы, чтобы суммы по сотне строк не обрастали хвостами float. */
const r2 = (n: number) => Math.round(n * 100) / 100;
const emptySum = (): Sum => ({ count: 0, amount: 0 });
const add = (s: Sum, amount: number) => {
  s.count += 1;
  s.amount = r2(s.amount + amount);
};

export function monthSummary(rows: WarenschadenClaim[], month: string): MonthSummary {
  const inMonth = rows.filter((r) => r.received_on && monthOf(r.received_on) === month);
  const total = emptySum();
  const noPrior = emptySum();
  const byStatus: Record<ByStatusKey, Sum> = { open: emptySum(), found: emptySum(), lost: emptySum(), rejected: emptySum() };
  const drivers = new Map<string | null, MonthSummary["byDriver"][number]>();
  const tours = new Map<string, { tour: string; count: number; amount: number }>();
  let company = 0;
  let driver = 0;

  for (const r of inMonth) {
    const amount = r.amount_eur ?? 0;
    add(total, amount);
    if (r.status in byStatus) add(byStatus[r.status as ByStatusKey], amount);
    if (r.no_prior_complaint) add(noPrior, amount);
    // Доли существуют только у потерянного: у остальных статусов суммы долей не считаем.
    const lost = r.status === "lost";
    if (lost) {
      company = r2(company + (r.company_eur ?? 0));
      driver = r2(driver + (r.driver_eur ?? 0));
    }

    let d = drivers.get(r.driver_id);
    if (!d) {
      d = { driverId: r.driver_id, count: 0, amount: 0, company: 0, driver: 0, byFault: { light: 0, medium: 0, gross: 0, intent: 0 } };
      drivers.set(r.driver_id, d);
    }
    d.count += 1;
    d.amount = r2(d.amount + amount);
    if (lost) {
      d.company = r2(d.company + (r.company_eur ?? 0));
      d.driver = r2(d.driver + (r.driver_eur ?? 0));
    }
    if (lost && r.fault_level && r.driver_eur) d.byFault[r.fault_level] = r2(d.byFault[r.fault_level] + r.driver_eur);

    const key = r.client_tour_no || "";
    const t = tours.get(key) ?? { tour: key, count: 0, amount: 0 };
    t.count += 1;
    t.amount = r2(t.amount + amount);
    tours.set(key, t);
  }

  return {
    month,
    total,
    byStatus,
    noPrior,
    expectedCount: rows.filter((r) => r.status === "expected").length,
    stillOpenCount: byStatus.open.count,
    company,
    driver,
    byDriver: [...drivers.values()].sort((a, b) => b.amount - a.amount),
    byTour: [...tours.values()].sort((a, b) => b.amount - a.amount),
  };
}

/** Последние `lastN` месяцев по `today`, свежий первым. `companyPaid` — null, пока сумму не внесли. */
export function monthsHistory(
  rows: WarenschadenClaim[],
  months: WarenschadenMonth[],
  lastN = 12,
  today: string,
): { month: string; claimed: number; lost: number; rejected: number; companyPaid: number | null; driverShare: number }[] {
  const paid = new Map(months.map((m) => [m.month.slice(0, 7), m.company_paid_eur]));
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  const out = [];
  for (let i = 0; i < lastN; i++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    const s = monthSummary(rows, key);
    out.push({
      month: key,
      claimed: s.total.amount,
      lost: s.byStatus.lost.amount,
      rejected: s.byStatus.rejected.amount,
      companyPaid: paid.get(key) ?? null,
      driverShare: s.driver,
    });
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
  }
  return out;
}

/** Напомнить внести «оплачено фирмой» — в последний рабочий день месяца. */
export function isLastWorkingDayOfMonth(today: string, holidays: ReadonlyMap<string, unknown>): boolean {
  if (!isWorkingDay(today, holidays)) return false;
  const d = new Date(`${today}T00:00:00Z`);
  for (let i = 0; i < 31; i++) {
    d.setUTCDate(d.getUTCDate() + 1);
    const iso = d.toISOString().slice(0, 10);
    if (iso.slice(0, 7) !== today.slice(0, 7)) return true;
    if (isWorkingDay(iso, holidays)) return false;
  }
  return true;
}
