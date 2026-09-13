import { describe, it, expect } from "vitest";
import {
  leaveDays,
  splitPaidUnpaid,
  vacationDaysUsed,
  workdaysInclusive,
  remainingVacation,
  proratedEntitlement,
  adjustmentForBalance,
} from "./vacation";

const v = (starts_on: string, ends_on: string, status: "planned" | "approved" = "approved") => ({
  leave_type: "vacation" as const,
  status,
  starts_on,
  ends_on,
});

describe("vacationDaysUsed", () => {
  it("считает будни: пн–пт = 5, а неделя целиком — тоже 5", () => {
    expect(vacationDaysUsed([v("2026-03-02", "2026-03-06")], 2026)).toBe(5);
    expect(vacationDaysUsed([v("2026-03-02", "2026-03-08")], 2026)).toBe(5);
    expect(vacationDaysUsed([v("2026-03-07", "2026-03-08")], 2026)).toBe(0);
  });

  it("ignores non-vacation leaves", () => {
    const leaves = [
      { leave_type: "unpaid" as const, starts_on: "2026-03-01", ends_on: "2026-03-10" },
      v("2026-04-01", "2026-04-01"),
    ];
    expect(vacationDaysUsed(leaves, 2026)).toBe(1);
  });

  it("clamps cross-year leaves to the year window", () => {
    // Dec 30 2025 → Jan 3 2026: only Jan 1-3 (3 days) count for 2026.
    // 1 (чт), 2 (пт) — будни; 3 января — суббота.
    expect(vacationDaysUsed([v("2025-12-30", "2026-01-03")], 2026)).toBe(2);
    // and the 2025 share is Dec 30, 31 = 2 days.
    expect(vacationDaysUsed([v("2025-12-30", "2026-01-03")], 2025)).toBe(2);
  });

  it("excludes leaves entirely outside the year", () => {
    expect(vacationDaysUsed([v("2027-01-05", "2027-01-10")], 2026)).toBe(0);
  });

  it("can filter by status when requested", () => {
    const leaves = [v("2026-02-02", "2026-02-03", "planned"), v("2026-03-02", "2026-03-02", "approved")];
    expect(vacationDaysUsed(leaves, 2026, { countStatuses: ["approved"] })).toBe(1);
    expect(vacationDaysUsed(leaves, 2026)).toBe(3); // default counts all
  });
});

describe("remainingVacation", () => {
  it("returns entitlement minus used", () => {
    expect(remainingVacation(30, [v("2026-03-02", "2026-03-06")], 2026)).toBe(25);
  });

  it("returns null when no entitlement is set", () => {
    expect(remainingVacation(null, [v("2026-03-02", "2026-03-06")], 2026)).toBeNull();
  });

  it("can go negative when overused", () => {
    expect(remainingVacation(3, [v("2026-03-02", "2026-03-06")], 2026)).toBe(-2);
  });

  it("pro-rates entitlement in the hire year and applies adjustment", () => {
    // Hired July 2026 → 6/12 of 24 = 12 days for 2026; minus 5 used = 7.
    expect(
      remainingVacation(24, [v("2026-03-02", "2026-03-06")], 2026, { employedSince: "2026-07-01" }),
    ).toBe(7);
    // +3 carryover adjustment.
    expect(
      remainingVacation(24, [], 2026, { employedSince: "2026-07-01", adjustment: 3 }),
    ).toBe(15);
  });
});

describe("proratedEntitlement", () => {
  it("full entitlement when no hire date or hired earlier", () => {
    expect(proratedEntitlement(30, null, 2026)).toBe(30);
    expect(proratedEntitlement(30, "2020-05-01", 2026)).toBe(30);
  });
  it("zero before the hire year", () => {
    expect(proratedEntitlement(30, "2027-01-01", 2026)).toBe(0);
  });
  it("pro-rates by months in the hire year", () => {
    expect(proratedEntitlement(24, "2026-07-01", 2026)).toBe(12); // Jul..Dec = 6 mo
    expect(proratedEntitlement(24, "2026-01-15", 2026)).toBe(24); // whole year
    expect(proratedEntitlement(24, "2026-12-20", 2026)).toBe(2); // Dec only = 1/12
  });
  it("null entitlement stays null", () => {
    expect(proratedEntitlement(null, "2026-07-01", 2026)).toBeNull();
  });
});

describe("proratedEntitlement with prorated=false", () => {
  it("gives the full annual entitlement from the first day", () => {
    expect(proratedEntitlement(24, "2026-07-01", 2026, { prorated: false })).toBe(24);
  });

  it("still gives nothing for years before the hire year", () => {
    expect(proratedEntitlement(24, "2026-07-01", 2025, { prorated: false })).toBe(0);
  });
});

describe("adjustmentForBalance", () => {
  it("returns the delta that makes the shown balance equal the entered one", () => {
    // Лимит 24, принят в июле → 12 дней; отгуляно 5 → система считает 7.
    // Человек говорит «на самом деле 10» → поправка +3.
    const delta = adjustmentForBalance(10, 24, [v("2026-03-02", "2026-03-06")], 2026, {
      employedSince: "2026-07-01",
    });
    expect(delta).toBe(3);
  });

  it("round-trips: applying the delta reproduces the entered balance", () => {
    const leaves = [v("2026-03-02", "2026-03-06")];
    const delta = adjustmentForBalance(10, 24, leaves, 2026, { employedSince: "2026-07-01" });
    expect(remainingVacation(24, leaves, 2026, { employedSince: "2026-07-01", adjustment: delta })).toBe(10);
  });

  it("returns 0 when there is no entitlement to correct", () => {
    expect(adjustmentForBalance(10, null, [], 2026)).toBe(0);
  });

  it("can be negative when the real balance is lower", () => {
    expect(adjustmentForBalance(20, 30, [], 2026)).toBe(-10);
  });
});

describe("границы отпускного расчёта", () => {
  it("приём 1 января даёт полный лимит уже в год приёма", () => {
    expect(proratedEntitlement(24, "2026-01-01", 2026)).toBe(24);
  });

  it("приём 31 декабря даёт один месяц из двенадцати", () => {
    expect(proratedEntitlement(24, "2026-12-31", 2026)).toBe(2);
  });

  it("год после приёма — всегда полный лимит, пропорция уже не при чём", () => {
    expect(proratedEntitlement(24, "2026-07-01", 2027)).toBe(24);
    expect(proratedEntitlement(24, "2026-07-01", 2027, { prorated: false })).toBe(24);
  });

  it("нулевой лимит остаётся нулём и не превращается в null", () => {
    expect(proratedEntitlement(0, "2026-07-01", 2026)).toBe(0);
    expect(remainingVacation(0, [], 2026)).toBe(0);
  });

  it("кривая дата приёма не роняет расчёт", () => {
    expect(proratedEntitlement(24, "не дата", 2026)).toBe(24);
    expect(proratedEntitlement(24, "", 2026)).toBe(24);
  });

  it("остаток можно выставить в ноль", () => {
    // Частый случай: человек отгулял всё, но прошлые отпуска в системе не заведены.
    const delta = adjustmentForBalance(0, 24, [], 2026);
    expect(delta).toBe(-24);
    expect(remainingVacation(24, [], 2026, { adjustment: delta })).toBe(0);
  });

  it("остаток можно выставить отрицательным — отгулял вперёд", () => {
    const delta = adjustmentForBalance(-3, 24, [], 2026);
    expect(remainingVacation(24, [], 2026, { adjustment: delta })).toBe(-3);
  });

  it("выключенная пропорция и заведённые отпуска считаются вместе", () => {
    // Принят в июле, лимит 24 без пропорции, отгулял 5 дней в марте → 19.
    expect(
      remainingVacation(24, [v("2026-03-02", "2026-03-06")], 2026, {
        employedSince: "2026-07-01",
        prorated: false,
      }),
    ).toBe(19);
  });

  it("поправка пересчитывается от того же режима, в каком показана", () => {
    // Ловушка: посчитать поправку с пропорцией, а показать без неё — и цифра
    // в карточке разойдётся с введённой.
    const opts = { employedSince: "2026-07-01", prorated: false };
    const delta = adjustmentForBalance(10, 24, [], 2026, opts);
    expect(remainingVacation(24, [], 2026, { ...opts, adjustment: delta })).toBe(10);
  });
});

describe("leaveDays", () => {
  it("считает дни включительно — один день это один день", () => {
    expect(leaveDays("2026-07-01", "2026-07-01")).toBe(1);
    expect(leaveDays("2026-07-01", "2026-07-05")).toBe(5);
  });

  it("через границу месяца и года", () => {
    expect(leaveDays("2026-12-28", "2027-01-03")).toBe(7);
  });

  it("конец раньше начала — не отпуск", () => {
    expect(leaveDays("2026-07-05", "2026-07-01")).toBe(0);
  });

  it("пустая или кривая дата даёт ноль", () => {
    expect(leaveDays("", "2026-07-05")).toBe(0);
    expect(leaveDays("2026-07-01", "не дата")).toBe(0);
  });
});

describe("splitPaidUnpaid", () => {
  it("хватает остатка — весь отпуск оплачиваемый", () => {
    expect(splitPaidUnpaid(10, 24)).toEqual({ paid: 10, unpaid: 0 });
  });

  it("не хватает — остаток оплачивается, хвост за свой счёт", () => {
    expect(splitPaidUnpaid(21, 18)).toEqual({ paid: 18, unpaid: 3 });
  });

  it("остатка нет вовсе — весь отпуск за свой счёт", () => {
    expect(splitPaidUnpaid(5, 0)).toEqual({ paid: 0, unpaid: 5 });
  });

  it("остаток уже отрицательный — оплачиваемых дней не появляется", () => {
    // Человек отгулял вперёд; новый отпуск целиком за свой счёт.
    expect(splitPaidUnpaid(5, -3)).toEqual({ paid: 0, unpaid: 5 });
  });

  it("лимит не задан — делить нечего, предупреждать не о чем", () => {
    expect(splitPaidUnpaid(5, null)).toBeNull();
  });

  it("дней ноль — предупреждать не о чем", () => {
    expect(splitPaidUnpaid(0, 10)).toBeNull();
  });
});

describe("отпуск от даты контракта (стажировка в стаж не идёт)", () => {
  it("истории занятости нет — расчёт прежний, от даты приёма", () => {
    // `undefined` и пустая строка означают «периодов не заводили»: у людей,
    // заведённых до появления истории, ничего не меняется.
    expect(proratedEntitlement(24, "2026-07-01", 2026, { contractSince: undefined })).toBe(12);
    expect(proratedEntitlement(24, "2026-07-01", 2026, { contractSince: "" })).toBe(12);
  });

  it("история есть, контракта в ней нет — начислено ноль", () => {
    // Явный `null` отличается от «не передано»: он значит, что периоды
    // заведены и контракта среди них нет. Идёт стажировка — отпуск не капает.
    expect(proratedEntitlement(24, "2026-07-01", 2026, { contractSince: null })).toBe(0);
  });

  it("контракт позже приёма — считаем от контракта, стажировка отпуска не даёт", () => {
    // Пришёл на стажировку в марте, контракт с июля: 6/12 от 24 = 12, а не 20.
    expect(proratedEntitlement(24, "2026-03-01", 2026, { contractSince: "2026-07-01" })).toBe(12);
  });

  it("контракт совпадает с приёмом — ничего не меняется", () => {
    expect(proratedEntitlement(24, "2026-07-01", 2026, { contractSince: "2026-07-01" })).toBe(
      proratedEntitlement(24, "2026-07-01", 2026),
    );
  });

  it("год стажировки отпуска не даёт вовсе", () => {
    // Стажировка с ноября 2025, контракт с февраля 2026 → за 2025 ноль.
    expect(proratedEntitlement(24, "2025-11-01", 2025, { contractSince: "2026-02-01" })).toBe(0);
  });

  it("контракт в прошлом году — полный лимит", () => {
    expect(proratedEntitlement(24, "2025-03-01", 2026, { contractSince: "2025-09-01" })).toBe(24);
  });

  it("контракт в году расчёта без пропорции — полный лимит с первого дня контракта", () => {
    expect(
      proratedEntitlement(24, "2026-03-01", 2026, { contractSince: "2026-07-01", prorated: false }),
    ).toBe(24);
    // но за год до контракта по-прежнему ноль
    expect(
      proratedEntitlement(24, "2025-11-01", 2025, { contractSince: "2026-02-01", prorated: false }),
    ).toBe(0);
  });

  it("контракт с декабря — одна двенадцатая, не ноль и не полный лимит", () => {
    expect(proratedEntitlement(24, "2026-05-01", 2026, { contractSince: "2026-12-15" })).toBe(2);
  });

  it("даты приёма нет, а контракт есть — считаем от контракта", () => {
    expect(proratedEntitlement(24, null, 2026, { contractSince: "2026-07-01" })).toBe(12);
  });

  it("кривая дата контракта не роняет расчёт", () => {
    expect(proratedEntitlement(24, "2026-03-01", 2026, { contractSince: "не дата" })).toBe(24);
  });

  it("остаток считается от контракта: отпуск во время стажировки съедает контрактные дни", () => {
    // Стажировка с марта, контракт с июля → лимит 12; отгуляно 5 дней в марте → 7.
    expect(
      remainingVacation(24, [v("2026-03-02", "2026-03-06")], 2026, {
        employedSince: "2026-03-01",
        contractSince: "2026-07-01",
      }),
    ).toBe(7);
  });

  it("поправка остатка считается от той же базы, что и показ", () => {
    const opts = { employedSince: "2026-03-01", contractSince: "2026-07-01" };
    const delta = adjustmentForBalance(10, 24, [], 2026, opts);
    expect(remainingVacation(24, [], 2026, { ...opts, adjustment: delta })).toBe(10);
  });
});

describe("отпуск во время стажировки", () => {
  it("контракта ещё нет — начислено ноль, а не пропорция от даты приёма", () => {
    // Правило пользователя дословно: «Идет расчет со дня рабочего контракта!»
    // Пока контракта нет, начислять нечего. Раньше здесь выходило 8 из 24:
    // расчёт откатывался на дату приёма, то есть на первый день практики.
    expect(
      proratedEntitlement(24, "2026-09-05", 2026, { prorated: true, contractSince: null }),
    ).toBe(0);
  });

  it("контракт появился — считаем от него", () => {
    expect(
      proratedEntitlement(24, "2026-09-05", 2026, { prorated: true, contractSince: "2026-09-15" }),
    ).toBe(8);
  });

  it("истории занятости нет — поведение прежнее, от даты приёма", () => {
    // contractSince не передан вовсе: у заведённых раньше людей ничего не
    // должно измениться.
    expect(proratedEntitlement(24, "2026-09-05", 2026, { prorated: true })).toBe(8);
  });

  it("остаток тоже ноль, а не отрицательный", () => {
    expect(
      remainingVacation(24, [], 2026, { employedSince: "2026-09-05", contractSince: null }),
    ).toBe(0);
  });
});

describe("workdaysInclusive", () => {
  it("две недели = 10 будней", () => {
    expect(workdaysInclusive("2026-09-07", "2026-09-20")).toBe(10);
  });
  it("выходные — ноль; обратный порядок — ноль", () => {
    expect(workdaysInclusive("2026-09-12", "2026-09-13")).toBe(0);
    expect(workdaysInclusive("2026-09-14", "2026-09-10")).toBe(0);
  });
  it("один будний день = 1", () => {
    expect(workdaysInclusive("2026-09-14", "2026-09-14")).toBe(1);
  });
});

describe("vacation_week (134): рабочая суббота", () => {
  it("пн–сб: неделя отпуска — 6 дней, воскресенье не списывается", () => {
    // 2026-09-14 — понедельник, 2026-09-20 — воскресенье.
    expect(workdaysInclusive("2026-09-14", "2026-09-20")).toBe(5);
    expect(workdaysInclusive("2026-09-14", "2026-09-20", "mon_sat")).toBe(6);
    expect(workdaysInclusive("2026-09-19", "2026-09-19", "mon_sat")).toBe(1); // суббота
    expect(workdaysInclusive("2026-09-20", "2026-09-20", "mon_sat")).toBe(0); // воскресенье
  });
  it("остаток учитывает настройку: две недели при пн–сб — 12 дней", () => {
    const leaves = [{ leave_type: "vacation" as const, starts_on: "2026-09-14", ends_on: "2026-09-27" }];
    expect(remainingVacation(30, leaves, 2026)).toBe(20);
    expect(remainingVacation(30, leaves, 2026, { week: "mon_sat" })).toBe(18);
  });
});
