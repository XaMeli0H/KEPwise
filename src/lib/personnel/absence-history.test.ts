import { describe, expect, it } from "vitest";
import { absenceHistory, absenceYears } from "./absence-history";

const leave = (starts_on: string, ends_on: string, leave_type = "vacation") => ({
  id: `l-${starts_on}`,
  leave_type,
  starts_on,
  ends_on,
});
const sick = (starts_on: string, ends_on: string | null) => ({
  id: `s-${starts_on}`,
  starts_on,
  ends_on,
});

describe("absenceHistory", () => {
  it("складывает отпуска и больничные в одну ленту, свежее сверху", () => {
    const out = absenceHistory(
      [leave("2026-03-02", "2026-03-06")],
      [sick("2026-07-01", "2026-07-03")],
    );
    expect(out.map((a) => [a.kind, a.starts_on, a.days])).toEqual([
      ["sick", "2026-07-01", 3],
      ["vacation", "2026-03-02", 5],
    ]);
  });

  it("различает виды отпуска", () => {
    const out = absenceHistory(
      [leave("2026-05-01", "2026-05-02", "unpaid"), leave("2026-04-01", "2026-04-01", "other"), leave("2026-03-02", "2026-03-03", "parental")],
      [],
    );
    expect(out.map((a) => a.kind)).toEqual(["unpaid", "other", "parental"]);
  });

  it("открытый больничный — без даты окончания и без числа дней", () => {
    // Человек болеет прямо сейчас: сколько это продлится, никто не знает.
    const [open] = absenceHistory([], [sick("2026-09-01", null)]);
    expect(open.ends_on).toBeNull();
    expect(open.days).toBeNull();
  });

  it("пусто — значит пусто", () => {
    expect(absenceHistory([], [])).toEqual([]);
  });
});

describe("absenceYears", () => {
  it("считает итоги по годам и видам", () => {
    const years = absenceYears(
      absenceHistory(
        [leave("2026-03-02", "2026-03-06"), leave("2025-08-01", "2025-08-10")],
        [sick("2026-07-01", "2026-07-03")],
      ),
    );
    expect(years[0]).toMatchObject({ year: 2026, vacation: 5, sick: 3 });
    // 1.08.2025 — пятница, 4–8 — будни: 6 рабочих дней из 10 календарных.
    expect(years[1]).toMatchObject({ year: 2025, vacation: 6 });
  });

  it("отсутствие через Новый год делится между годами", () => {
    // Иначе итог за год расходился бы с остатком отпуска, который тоже режет
    // период по границе года.
    const years = absenceYears(absenceHistory([leave("2025-12-30", "2026-01-03")], []));
    expect(years.find((y) => y.year === 2025)?.vacation).toBe(2);
    // 1 (чт) и 2 (пт) января — будни, 3-е — суббота.
    expect(years.find((y) => y.year === 2026)?.vacation).toBe(2);
  });

  it("открытый больничный в итоги не попадает", () => {
    const years = absenceYears(absenceHistory([], [sick("2026-09-01", null)]));
    expect(years[0]).toMatchObject({ year: 2026, sick: 0 });
  });

  it("годы идут от свежего к старому", () => {
    const years = absenceYears(
      absenceHistory([leave("2024-01-01", "2024-01-02"), leave("2026-01-01", "2026-01-02")], []),
    );
    expect(years.map((y) => y.year)).toEqual([2026, 2024]);
  });
});
