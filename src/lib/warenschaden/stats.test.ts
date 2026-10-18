import { describe, expect, it } from "vitest";
import type { WarenschadenClaim, WarenschadenMonth } from "@/types/database";
import { isLastWorkingDayOfMonth, monthOf, monthSummary, monthsHistory } from "./stats";

const claim = (o: Partial<WarenschadenClaim>): WarenschadenClaim =>
  ({
    id: "x", status: "open", received_on: "2026-10-05", amount_eur: 100, company_eur: null, driver_eur: null,
    fault_level: null, driver_id: "d1", client_tour_no: "T1", no_prior_complaint: false, ...o,
  }) as WarenschadenClaim;

describe("monthOf", () => {
  it("YYYY-MM", () => expect(monthOf("2026-10-05")).toBe("2026-10"));
});

describe("monthSummary", () => {
  const rows = [
    claim({ id: "1", status: "open", amount_eur: 100 }),
    claim({ id: "2", status: "lost", amount_eur: 50, company_eur: 25, driver_eur: 25, fault_level: "gross" }),
    claim({ id: "3", status: "expected", received_on: null, amount_eur: null }),
    claim({ id: "4", status: "found", received_on: "2026-09-30", amount_eur: 999 }),
  ];
  const s = monthSummary(rows, "2026-10");
  it("итоги месяца", () => {
    expect(s.total).toEqual({ count: 2, amount: 150 });
    expect(s.byStatus.lost).toEqual({ count: 1, amount: 50 });
    expect(s.byStatus.open).toEqual({ count: 1, amount: 100 });
    expect(s.stillOpenCount).toBe(1);
    expect(s.company).toBe(25);
    expect(s.driver).toBe(25);
  });
  it("доли считаются только у потерянного", () => {
    const f = monthSummary([...rows, claim({ id: "5", status: "found", company_eur: 40, driver_eur: 40, fault_level: "light" })], "2026-10");
    expect(f.company).toBe(25);
    expect(f.driver).toBe(25);
    expect(f.byDriver[0].driver).toBe(25);
    expect(f.byDriver[0].byFault.light).toBe(0);
  });
  it("ожидаемые — без привязки к месяцу", () => {
    expect(s.expectedCount).toBe(1);
  });
  it("по водителю и вине", () => {
    expect(s.byDriver[0].byFault.gross).toBe(25);
    expect(s.byDriver[0].count).toBe(2);
  });
  it("по туру и «без жалобы»", () => {
    expect(s.byTour).toEqual([{ tour: "T1", count: 2, amount: 150 }]);
    expect(s.noPrior).toEqual({ count: 0, amount: 0 });
  });
});

describe("monthsHistory", () => {
  const rows = [
    claim({ id: "1", status: "lost", amount_eur: 50, company_eur: 25, driver_eur: 25 }),
    claim({ id: "2", status: "rejected", amount_eur: 30 }),
  ];
  const months = [{ month: "2026-10-01", company_paid_eur: 20 }] as WarenschadenMonth[];
  it("последние N месяцев, свежий первым; оплата null если не внесена", () => {
    const h = monthsHistory(rows, months, 2, "2026-10-18");
    expect(h.map((x) => x.month)).toEqual(["2026-10", "2026-09"]);
    expect(h[0]).toEqual({ month: "2026-10", claimed: 80, lost: 50, rejected: 30, companyPaid: 20, driverShare: 25 });
    expect(h[1].companyPaid).toBeNull();
  });
});

describe("isLastWorkingDayOfMonth", () => {
  it("31.10.2026 — суббота, значит пятница 30-е последняя", () => {
    expect(isLastWorkingDayOfMonth("2026-10-30", new Map())).toBe(true);
    expect(isLastWorkingDayOfMonth("2026-10-29", new Map())).toBe(false);
  });
});
