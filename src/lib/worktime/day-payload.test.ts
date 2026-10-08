import { describe, expect, it } from "vitest";
import { dayPayload } from "./day-payload";

const M = "2026-10";
const code = (fn: () => unknown): string | null => {
  try {
    fn();
    return null;
  } catch (e) {
    return (e as { digest?: string }).digest ?? String(e);
  }
};

describe("dayPayload: день → элемент worktime_save_days (233)", () => {
  it("часы и код → {date, minutes, code, absent_minutes}", () => {
    expect(dayPayload({ date: "2026-10-05", minutes: 480, code: null, absentMinutes: null }, M)).toEqual({
      date: "2026-10-05",
      minutes: 480,
      code: null,
      absent_minutes: null,
    });
  });
  it("SA с часами отсутствия", () => {
    expect(dayPayload({ date: "2026-10-05", minutes: 240, code: "SA", absentMinutes: 240 }, M)).toEqual({
      date: "2026-10-05",
      minutes: 240,
      code: "SA",
      absent_minutes: 240,
    });
  });
  it("clear → {date, clear: true}, прочие поля не уходят", () => {
    expect(dayPayload({ date: "2026-10-05", clear: true, minutes: 480 }, M)).toEqual({
      date: "2026-10-05",
      clear: true,
    });
  });
  it("X (скрытый больничный у провайдера) без часов проходит как есть", () => {
    expect(
      (dayPayload({ date: "2026-10-05", minutes: null, code: "X", absentMinutes: null }, M) as { code: unknown }).code,
    ).toBe("X");
  });
  it("K и X с часами — code_with_hours (больничный без часов)", () => {
    for (const code of ["K", "X"] as const) {
      expect(() => dayPayload({ date: "2026-10-05", minutes: 180, code, absentMinutes: null }, M)).toThrow(
        "errWorktimeCodeWithHours",
      );
    }
  });
  it("старые ключи времени в выход не попадают", () => {
    const out = dayPayload(
      {
        date: "2026-10-05",
        minutes: 60,
        code: null,
        absentMinutes: null,
        startsAt: "08:00",
      },
      M,
    );
    expect(Object.keys(out).sort()).toEqual(["absent_minutes", "code", "date", "minutes"]);
  });
  it("часы больше суток — своя причина", () => {
    expect(
      code(() =>
        dayPayload(
          {
            date: "2026-10-05",
            minutes: 1441,
            code: null,
            absentMinutes: null,
          },
          M,
        ),
      ),
    ).toBe("errWorktimeDurationTooLong");
  });
  it.each([
    ["дробные минуты", { minutes: 90.5 }],
    ["минус", { minutes: -1 }],
    ["строка", { minutes: "480" }],
    ["чужой код", { code: "E" }],
    ["отсутствие без SA/SU", { minutes: 240, absentMinutes: 60 }],
    ["отсутствие больше суток", { code: "SA", absentMinutes: 1441 }],
  ])("%s → errWorktimeBadInput", (_, p) => {
    expect(
      code(() =>
        dayPayload(
          {
            date: "2026-10-05",
            minutes: null,
            code: null,
            absentMinutes: null,
            ...p,
          },
          M,
        ),
      ),
    ).toBe("errWorktimeBadInput");
  });
  it("часы у U/UU/WE/FREI → errWorktimeCodeWithHours", () => {
    for (const c of ["U", "UU", "WE", "FREI"]) {
      expect(code(() => dayPayload({ date: "2026-10-05", minutes: 60, code: c, absentMinutes: null }, M))).toBe(
        "errWorktimeCodeWithHours",
      );
    }
    // 0 часов при U — можно.
    expect(
      (dayPayload({ date: "2026-10-05", minutes: 0, code: "U", absentMinutes: null }, M) as { minutes: unknown })
        .minutes,
    ).toBe(0);
  });
  it("дата вне месяца — bad input; несуществующая дата — errDateInvalid", () => {
    expect(code(() => dayPayload({ date: "2026-11-01", minutes: 60, code: null, absentMinutes: null }, M))).toBe(
      "errWorktimeBadInput",
    );
    expect(
      code(() => dayPayload({ date: "2026-02-30", minutes: 60, code: null, absentMinutes: null }, "2026-02")),
    ).toBe("errDateInvalid");
  });
  it("не объект → bad input", () => {
    expect(code(() => dayPayload(null, M))).toBe("errWorktimeBadInput");
    expect(code(() => dayPayload("2026-10-05", M))).toBe("errWorktimeBadInput");
  });
});
