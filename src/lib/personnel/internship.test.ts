import { describe, expect, it } from "vitest";
import { ageYears, isIntern, newcomerSince, tenure, vacationBase } from "./internship";

const T = "2026-09-12";

describe("isIntern", () => {
  it("практика началась, контракта нет — стажёр", () => {
    expect(isIntern({ internship_started_on: "2026-09-01", employed_since: null }, T)).toBe(true);
  });
  it("контракт в будущем — ещё стажёр", () => {
    expect(isIntern({ internship_started_on: "2026-09-01", employed_since: "2026-09-15" }, T)).toBe(true);
  });
  it("контракт с сегодняшнего дня — не стажёр", () => {
    expect(isIntern({ internship_started_on: "2026-09-01", employed_since: T }, T)).toBe(false);
  });
  it("без практики — не стажёр, даже без контракта", () => {
    expect(isIntern({ internship_started_on: null, employed_since: null }, T)).toBe(false);
  });
  it("практика в будущем — ещё не стажёр", () => {
    expect(isIntern({ internship_started_on: "2026-09-20", employed_since: null }, T)).toBe(false);
  });
  it("ушёл или в архиве — не стажёр", () => {
    expect(isIntern({ internship_started_on: "2026-08-01", employed_since: null, employed_until: "2026-09-01" }, T)).toBe(false);
    expect(isIntern({ internship_started_on: "2026-08-01", employed_since: null, archived_at: "2026-09-01T10:00:00Z" }, T)).toBe(false);
  });
});

describe("vacationBase", () => {
  it("контракт есть — от него", () => {
    expect(vacationBase({ internship_started_on: "2026-01-01", employed_since: "2026-02-01" })).toBe("2026-02-01");
  });
  it("только практика — null (не начисляем)", () => {
    expect(vacationBase({ internship_started_on: "2026-01-01", employed_since: null })).toBeNull();
  });
  it("ни того ни другого — undefined (как раньше)", () => {
    expect(vacationBase({ internship_started_on: null, employed_since: null })).toBeUndefined();
  });
});

describe("ageYears / tenure", () => {
  it("возраст: день рождения завтра — ещё 35", () => {
    expect(ageYears("1990-09-13", T)).toBe(35);
    expect(ageYears("1990-09-12", T)).toBe(36);
  });
  it("стаж 2024-02-01 → 2 г. 7 мес.", () => {
    expect(tenure("2024-02-01", T)).toEqual({ years: 2, months: 7 });
  });
  it("стаж меньше месяца — 0 г. 0 мес.", () => {
    expect(tenure("2026-09-01", T)).toEqual({ years: 0, months: 0 });
  });
  it("контракт в будущем или пусто — null", () => {
    expect(tenure("2026-10-01", T)).toBeNull();
    expect(tenure(null, T)).toBeNull();
  });
});

describe("newcomerSince", () => {
  it("поздняя из двух дат", () => {
    expect(newcomerSince({ internship_started_on: "2026-04-01", employed_since: "2026-09-01" })).toBe("2026-09-01");
  });
  it("одна дата — она", () => {
    expect(newcomerSince({ internship_started_on: "2026-04-01", employed_since: null })).toBe("2026-04-01");
  });
  it("нет дат — null", () => {
    expect(newcomerSince({ internship_started_on: null, employed_since: null })).toBeNull();
  });
});
