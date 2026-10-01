import { describe, it, expect } from "vitest";
import { holidaysBetween } from "./holidays";
import {
  lastWorkdayBefore,
  leaveDays,
  splitPaidUnpaid,
  vacationDaysUsed,
  workdaysInclusive,
  remainingVacation,
  proratedEntitlement,
  adjustmentForBalance,
  waitingPeriodLastDay,
  splitLeaveByYear,
  splitPaidUnpaidByYear,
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
    expect(proratedEntitlement(24, "2026-01-15", 2026)).toBe(22); // январь не полный: Feb..Dec = 11 mo
    expect(proratedEntitlement(24, "2026-12-20", 2026)).toBe(0); // ни одного полного месяца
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

  it("приём 31 декабря не даёт ни одного полного месяца", () => {
    expect(proratedEntitlement(24, "2026-12-31", 2026)).toBe(0);
    expect(proratedEntitlement(24, "2026-12-01", 2026)).toBe(2);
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

  it("контракт с 1 декабря — одна двенадцатая; с 15-го — декабрь не полный, ноль (§ 5 BUrlG)", () => {
    expect(proratedEntitlement(24, "2026-05-01", 2026, { contractSince: "2026-12-01" })).toBe(2);
    expect(proratedEntitlement(24, "2026-05-01", 2026, { contractSince: "2026-12-15" })).toBe(0);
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
    ).toBe(6); // сентябрь не полный: Oct..Dec
  });

  it("истории занятости нет — поведение прежнее, от даты приёма", () => {
    // contractSince не передан вовсе: у заведённых раньше людей ничего не
    // должно измениться.
    expect(proratedEntitlement(24, "2026-09-05", 2026, { prorated: true })).toBe(6); // Oct..Dec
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

describe("proratedEntitlement по BUrlG / DATEV (14.09.2026)", () => {
  it("месяц приёма идёт в счёт только с 1-го числа", () => {
    expect(proratedEntitlement(30, "2026-03-01", 2026)).toBe(25); // Mar..Dec = 10
    expect(proratedEntitlement(30, "2026-03-02", 2026)).toBe(23); // Apr..Dec = 9 → 22,5 → 23
  });

  it("дробь: от половины вверх, меньше половины остаётся (§ 5 Abs. 2)", () => {
    expect(proratedEntitlement(26, "2026-08-01", 2026)).toBe(11); // 26·5/12 = 10,83 → 11
    expect(proratedEntitlement(25, "2026-08-01", 2026)).toBe(10.42); // 10,4167 остаётся
    expect(proratedEntitlement(30, "2026-08-01", 2026)).toBe(13); // 12,5 → 13
  });

  it("уход в первом полугодии — двенадцатые за полные месяцы", () => {
    expect(proratedEntitlement(24, "2020-01-01", 2026, { employedUntil: "2026-03-31" })).toBe(6);
    expect(proratedEntitlement(24, "2020-01-01", 2026, { employedUntil: "2026-03-15" })).toBe(4); // март не полный
  });

  it("уход во втором полугодии после Wartezeit — полный отпуск", () => {
    expect(proratedEntitlement(24, "2020-01-01", 2026, { employedUntil: "2026-07-01" })).toBe(24);
    expect(proratedEntitlement(24, "2026-01-01", 2026, { employedUntil: "2026-08-31" })).toBe(24);
  });

  it("уход до конца Wartezeit — двенадцатые даже во втором полугодии", () => {
    // Пришёл 1 мая, ушёл 31 августа: шесть месяцев не отработал → 4/12.
    expect(proratedEntitlement(24, "2026-05-01", 2026, { employedUntil: "2026-08-31" })).toBe(8);
  });

  it("год после ухода — ноль; выключенная пропорция не отменяет правило ухода", () => {
    expect(proratedEntitlement(24, "2020-01-01", 2027, { employedUntil: "2026-08-31" })).toBe(0);
    expect(proratedEntitlement(24, "2026-05-01", 2026, { prorated: false, employedUntil: "2026-03-31" })).toBe(6);
  });

  it("праздники земли не списываются из отпуска", () => {
    // Берлин 2026: 1 мая (пт) — праздник. Неделя 27.04–01.05 = 4 дня, не 5.
    const holidays = new Set(["2026-05-01"]);
    expect(workdaysInclusive("2026-04-27", "2026-05-01")).toBe(5);
    expect(workdaysInclusive("2026-04-27", "2026-05-01", "mon_fri", holidays)).toBe(4);
    expect(remainingVacation(24, [v("2026-04-27", "2026-05-01")], 2026, { holidays })).toBe(20);
  });
});

describe("Wartezeit § 4 BUrlG: граница по §§ 187 II, 188 BGB (QA 14.09, находка D)", () => {
  it("последний день срока — включительно, конец месяца зажат", () => {
    expect(waitingPeriodLastDay("2026-03-01")).toBe("2026-08-31");
    expect(waitingPeriodLastDay("2026-03-15")).toBe("2026-09-14");
    expect(waitingPeriodLastDay("2026-03-31")).toBe("2026-09-30"); // «31.09» нет → § 188 III
    expect(waitingPeriodLastDay("2026-08-31")).toBe("2027-02-28"); // через год, не 03.03
    expect(waitingPeriodLastDay("2027-08-30")).toBe("2028-02-29"); // високосный
    expect(waitingPeriodLastDay("2027-08-29")).toBe("2028-02-28");
    expect(waitingPeriodLastDay("2026-07-01")).toBe("2026-12-31");
  });

  // Пары из прогона: ушёл последним днём полугодия — полный отпуск; днём раньше — двенадцатые.
  it.each([
    ["2026-03-01", "2026-08-31", 28],
    ["2026-03-01", "2026-08-30", 12], // март–июль = 5/12 → 11,67 → 12
    ["2026-03-15", "2026-09-14", 28],
    ["2026-03-15", "2026-09-13", 12], // апрель–август = 5/12
    ["2026-03-31", "2026-09-30", 28],
    ["2026-03-31", "2026-09-29", 12], // апрель–август = 5/12
  ])("принят %s, ушёл %s → %d", (since, until, expected) => {
    expect(proratedEntitlement(28, since, 2026, { employedUntil: until })).toBe(expected);
  });

  it("то же через дату рабочего контракта", () => {
    expect(
      proratedEntitlement(28, "2026-02-01", 2026, { contractSince: "2026-03-15", employedUntil: "2026-09-14" }),
    ).toBe(28);
  });
});

describe("splitLeaveByYear", () => {
  it("делит заявку через Новый год: 29.12.2026–04.01.2027", () => {
    // 29.12 вт, 30.12 ср, 31.12 чт → 3 дня; 01.01 пт (праздник), 04.01 пн → 1 день.
    expect(splitLeaveByYear("2026-12-29", "2027-01-04", "mon_fri", new Set(["2027-01-01"]))).toEqual([
      { year: 2026, days: 3 },
      { year: 2027, days: 1 },
    ]);
  });

  it("без праздников 01.01 тоже списывается", () => {
    expect(splitLeaveByYear("2026-12-29", "2027-01-04", "mon_fri")).toEqual([
      { year: 2026, days: 3 },
      { year: 2027, days: 2 },
    ]);
  });

  it("заявка внутри одного года — одна часть", () => {
    expect(splitLeaveByYear("2026-07-06", "2026-07-10", "mon_fri")).toEqual([{ year: 2026, days: 5 }]);
  });

  it("mon_sat считает субботу", () => {
    expect(splitLeaveByYear("2026-12-28", "2027-01-02", "mon_sat")).toEqual([
      { year: 2026, days: 4 },
      { year: 2027, days: 2 },
    ]);
  });

  it("перевёрнутые или пустые даты — пусто", () => {
    expect(splitLeaveByYear("2026-07-10", "2026-07-06", "mon_fri")).toEqual([]);
    expect(splitLeaveByYear("", "", "mon_fri")).toEqual([]);
  });

  it("год без рабочих дней не попадает в список", () => {
    // Пт 31.12.2027, затем сб–вс 01–02.01.2028: в 2028 рабочих дней нет.
    expect(splitLeaveByYear("2027-12-31", "2028-01-02", "mon_fri")).toEqual([{ year: 2027, days: 1 }]);
  });
});

describe("splitPaidUnpaidByYear", () => {
  const bal = (remaining: number | null, next: number | null, nextCarryLinked = true) => ({
    year: 2026,
    remaining,
    next,
    nextCarryLinked,
  });

  it("одна часть в текущем году — как splitPaidUnpaid", () => {
    expect(splitPaidUnpaidByYear([{ year: 2026, days: 5 }], bal(3, 30))).toEqual({ paid: 3, unpaid: 2 });
  });

  it("дни следующего года сверяются с остатком следующего года", () => {
    // Остаток 2026 — 0: 3 дня декабря за свой счёт; январь — из права 2027.
    expect(
      splitPaidUnpaidByYear([{ year: 2026, days: 3 }, { year: 2027, days: 2 }], bal(0, 26)),
    ).toEqual({ paid: 2, unpaid: 3 });
  });

  it("оплаченные дни Y уменьшают перенос в Y+1, если перенос считается сам", () => {
    // Остаток 2026 — 3, следующего (вместе с переносом 3) — 4: заявка 3 + 4.
    // 3 дня декабря оплачены, перенос станет 0 → в 2027 остаётся 1 из 4.
    expect(
      splitPaidUnpaidByYear([{ year: 2026, days: 3 }, { year: 2027, days: 4 }], bal(3, 4)),
    ).toEqual({ paid: 4, unpaid: 3 });
  });

  it("ручной перенос Y+1 не зависит от Y", () => {
    expect(
      splitPaidUnpaidByYear([{ year: 2026, days: 3 }, { year: 2027, days: 4 }], bal(3, 4, false)),
    ).toEqual({ paid: 7, unpaid: 0 });
  });

  it("остаток не известен — делить нечего", () => {
    expect(splitPaidUnpaidByYear([{ year: 2026, days: 3 }], bal(null, null))).toBeNull();
  });

  it("дни следующего года без остатка следующего года — не делим их", () => {
    expect(
      splitPaidUnpaidByYear([{ year: 2026, days: 3 }, { year: 2027, days: 2 }], bal(1, null)),
    ).toEqual({ paid: 1, unpaid: 2 });
  });

  it("заявка целиком в другом году — молчим", () => {
    expect(splitPaidUnpaidByYear([{ year: 2028, days: 3 }], bal(0, 0))).toBeNull();
    expect(splitPaidUnpaidByYear([], bal(5, 5))).toBeNull();
  });
});

describe("lastWorkdayBefore — последний рабочий день перед датой", () => {
  // Реальный случай владельца: практика 14.09–25.09.2026, договор с пн 28.09.
  it("договор с понедельника, пн–пт → пятница", () => {
    expect(lastWorkdayBefore("2026-09-28", "mon_fri")).toBe("2026-09-25");
  });
  it("пн–сб → суббота", () => {
    expect(lastWorkdayBefore("2026-09-28", "mon_sat")).toBe("2026-09-26");
  });
  it("договор со среды → вторник", () => {
    expect(lastWorkdayBefore("2026-09-30", "mon_fri")).toBe("2026-09-29");
  });
  it("Ostermontag и Karfreitag земли пропускаются → четверг перед Karfreitag", () => {
    const holidays = holidaysBetween(2026, 2026, "BE");
    expect(lastWorkdayBefore("2026-04-06", "mon_fri", holidays)).toBe("2026-04-02");
    expect(lastWorkdayBefore("2026-04-07", "mon_fri", holidays)).toBe("2026-04-02");
  });
  it("через Новый год", () => {
    const holidays = holidaysBetween(2026, 2027, "BE");
    expect(lastWorkdayBefore("2027-01-04", "mon_fri", holidays)).toBe("2026-12-31");
  });
  it("кривая дата — null", () => {
    expect(lastWorkdayBefore("2026-13-40", "mon_fri")).toBeNull();
  });
});
