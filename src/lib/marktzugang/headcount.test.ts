import { describe, expect, it } from "vitest";
import { emptyHeadcounts, headcountOn } from "./headcount";

const TODAY = "2026-08-30";

describe("headcountOn", () => {
  it("пустой вход даёт нули по всем категориям", () => {
    const result = headcountOn([], TODAY);
    expect(result).toEqual(emptyHeadcounts());
    expect(Object.values(result).every((n) => n === 0)).toBe(true);
  });

  it("считает работающих на дату", () => {
    const result = headcountOn(
      [
        { employment_type: "full_time", employed_since: "2020-01-01", employed_until: null, archived_at: null },
        { employment_type: "full_time", employed_since: "2026-01-01", employed_until: null, archived_at: null },
        { employment_type: "mini_job", employed_since: "2024-01-01", employed_until: null, archived_at: null },
      ],
      TODAY,
    );
    expect(result.full_time).toBe(2);
    expect(result.mini_job).toBe(1);
    expect(result.part_time).toBe(0);
  });

  it("не считает ещё не вышедших", () => {
    const result = headcountOn(
      [{ employment_type: "full_time", employed_since: "2026-09-01", employed_until: null, archived_at: null }],
      TODAY,
    );
    expect(result.full_time).toBe(0);
  });

  it("не считает уволенных", () => {
    const result = headcountOn(
      [{ employment_type: "full_time", employed_since: "2020-01-01", employed_until: "2026-08-29", archived_at: null }],
      TODAY,
    );
    expect(result.full_time).toBe(0);
  });

  it("уволенного в сам день увольнения ещё считает", () => {
    const result = headcountOn(
      [{ employment_type: "full_time", employed_since: "2020-01-01", employed_until: TODAY, archived_at: null }],
      TODAY,
    );
    expect(result.full_time).toBe(1);
  });

  it("archived_at работает как запасная дата ухода", () => {
    const result = headcountOn(
      [
        {
          employment_type: "part_time",
          employed_since: "2020-01-01",
          employed_until: null,
          archived_at: "2026-05-04T10:00:00.000Z",
        },
      ],
      TODAY,
    );
    expect(result.part_time).toBe(0);
  });

  it("employed_since = null означает «давно»", () => {
    const result = headcountOn(
      [{ employment_type: "borrowed", employed_since: null, employed_until: null, archived_at: null }],
      TODAY,
    );
    expect(result.borrowed).toBe(1);
  });
});
