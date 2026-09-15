import { describe, it, expect } from "vitest";
import { buildYearPlan } from "./year-plan";
import { dayCountsAsLeave } from "./absence";

// С 14.09 план считает ДНИ, СПИСЫВАЕМЫЕ С ОТПУСКА, а не календарные: выходные
// не списываются, и показывать их числом значило спорить с балансом на том же
// экране. Числа ниже пересчитаны под это правило.
describe("buildYearPlan", () => {
  it("counts inclusive days into the right month", () => {
    const rows = buildYearPlan(
      [{ employee_id: "a", starts_on: "2026-03-10", ends_on: "2026-03-14" }],
      2026,
    );
    expect(rows).toHaveLength(1);
    // 10–14 марта 2026: 14-е — суббота, она не списывается.
    expect(rows[0].perMonth[2]).toBe(4);
    expect(rows[0].total).toBe(4);
  });

  it("splits a period across months", () => {
    const [row] = buildYearPlan(
      [{ employee_id: "a", starts_on: "2026-01-30", ends_on: "2026-02-02" }],
      2026,
    );
    // 30.01 пятница, 31.01 суббота; 01.02 воскресенье, 02.02 понедельник.
    expect(row.perMonth[0]).toBe(1);
    expect(row.perMonth[1]).toBe(1);
    expect(row.total).toBe(2);
  });

  it("clamps to the requested year and ignores other years", () => {
    const rows = buildYearPlan(
      [
        { employee_id: "a", starts_on: "2025-12-28", ends_on: "2026-01-02" },
        { employee_id: "b", starts_on: "2027-01-01", ends_on: "2027-01-05" },
      ],
      2026,
    );
    const a = rows.find((r) => r.employee_id === "a")!;
    expect(a.perMonth[0]).toBe(2); // 1 и 2 января 2026 — четверг и пятница
    expect(rows.find((r) => r.employee_id === "b")).toBeUndefined();
  });

  it("aggregates multiple periods per employee", () => {
    const [row] = buildYearPlan(
      [
        { employee_id: "a", starts_on: "2026-05-01", ends_on: "2026-05-03" },
        { employee_id: "a", starts_on: "2026-08-10", ends_on: "2026-08-11" },
      ],
      2026,
    );
    // 1–3 мая: пятница, суббота, воскресенье → списывается только пятница.
    expect(row.perMonth[4]).toBe(1);
    expect(row.perMonth[7]).toBe(2); // 10 и 11 августа — понедельник и вторник
    expect(row.total).toBe(3);
  });

  it("открытый период считается до конца года — человек всё ещё отсутствует", () => {
    // Так же, как в месячном календаре: null = отсутствует и сегодня.
    const [row] = buildYearPlan(
      [{ employee_id: "a", starts_on: "2026-06-15", ends_on: null }],
      2026,
    );
    expect(row.perMonth[5]).toBe(12); // 15–30 июня, без выходных
    expect(row.perMonth[11]).toBe(23);
    expect(row.total).toBe(144);
  });
});

describe("годовой план считает списываемые дни, а не календарные", () => {
  // Сентябрь 2026: 1-е — вторник. Отпуск 1–25 = 25 календарных дней,
  // из них выходные 5,6,12,13,19,20 — шесть. Остаётся 19.
  const sept = [{ employee_id: "e1", starts_on: "2026-09-01", ends_on: "2026-09-25" }];

  it("пн–пт: 19 дней, а не 25 — столько же спишет баланс", () => {
    const [row] = buildYearPlan(sept, 2026);
    expect(row.perMonth[8]).toBe(19);
    expect(row.total).toBe(19);
  });

  it("пн–сб: субботы считаются, воскресенья нет — 22", () => {
    const [row] = buildYearPlan(sept, 2026, "mon_sat");
    expect(row.perMonth[8]).toBe(22);
  });

  it("отпуск целиком на выходных не даёт ни одного дня", () => {
    const [row] = buildYearPlan(
      [{ employee_id: "e1", starts_on: "2026-09-05", ends_on: "2026-09-06" }],
      2026,
    ) ?? [];
    expect(row?.perMonth[8] ?? 0).toBe(0);
  });
});

describe("dayCountsAsLeave", () => {
  it("воскресенье не списывается никогда", () => {
    expect(dayCountsAsLeave("2026-09-06")).toBe(false);
    expect(dayCountsAsLeave("2026-09-06", "mon_sat")).toBe(false);
  });

  it("суббота — только у фирмы с рабочей субботой", () => {
    expect(dayCountsAsLeave("2026-09-05")).toBe(false);
    expect(dayCountsAsLeave("2026-09-05", "mon_sat")).toBe(true);
  });

  it("праздник земли не списывается, как воскресенье", () => {
    const holidays = new Set(["2026-05-01"]);
    expect(dayCountsAsLeave("2026-05-01")).toBe(true);
    expect(dayCountsAsLeave("2026-05-01", "mon_fri", holidays)).toBe(false);
  });

  it("будни списываются при любой настройке", () => {
    for (const iso of ["2026-09-14", "2026-09-18"]) {
      expect(dayCountsAsLeave(iso)).toBe(true);
      expect(dayCountsAsLeave(iso, "mon_sat")).toBe(true);
    }
  });
});
