import { describe, expect, it } from "vitest";
import {
  anniversaryYears,
  birthdayPeople,
  isBirthdayOn,
  todayIso,
  yearsLabel,
} from "./celebrations";

describe("isBirthdayOn", () => {
  it("matches the day and month, ignoring the year", () => {
    expect(isBirthdayOn("1985-03-15", "2026-03-15")).toBe(true);
    expect(isBirthdayOn("1985-03-15", "2026-03-16")).toBe(false);
  });

  it("celebrates a 29 February birthday on the 28th in a common year", () => {
    // Иначе человек с 29 февраля остался бы без поздравления три года из четырёх.
    expect(isBirthdayOn("2000-02-29", "2028-02-29")).toBe(true);
    expect(isBirthdayOn("2000-02-29", "2026-02-28")).toBe(true);
    // А в високосный год 28-е — не его день, он празднует завтра.
    expect(isBirthdayOn("2000-02-29", "2028-02-28")).toBe(false);
  });

  it("does not congratulate the 28th of February crowd on the 29th", () => {
    expect(isBirthdayOn("1990-02-28", "2028-02-29")).toBe(false);
  });

  it("stays quiet for an empty or broken date", () => {
    expect(isBirthdayOn(null, "2026-03-15")).toBe(false);
    expect(isBirthdayOn("", "2026-03-15")).toBe(false);
    expect(isBirthdayOn("не дата", "2026-03-15")).toBe(false);
  });
});

describe("todayIso", () => {
  it("takes the day in the company's timezone, not the server's", () => {
    // 31 декабря 23:30 UTC в Берлине — уже 1 января.
    const newYearEve = new Date("2026-12-31T23:30:00Z");
    expect(todayIso("Europe/Berlin", newYearEve)).toBe("2027-01-01");
    expect(todayIso("UTC", newYearEve)).toBe("2026-12-31");
  });
});

describe("birthdayPeople", () => {
  const roster = [
    { id: "1", full_name: "Olga", birth_date: "1990-03-15" },
    { id: "2", full_name: "Ion", birth_date: "1988-07-02" },
    { id: "3", full_name: "Ana", birth_date: null },
    { id: "4", full_name: "Petru", birth_date: "1975-03-15" },
  ];

  it("returns everyone celebrating today, in roster order", () => {
    expect(birthdayPeople(roster, "2026-03-15").map((e) => e.full_name)).toEqual(["Olga", "Petru"]);
  });

  it("returns nobody on a quiet day", () => {
    expect(birthdayPeople(roster, "2026-01-09")).toEqual([]);
  });
});

describe("anniversaryYears", () => {
  it("counts full years on the very day", () => {
    expect(anniversaryYears("2021-03-15", "2026-03-15")).toBe(5);
    expect(anniversaryYears("2025-09-08", "2026-09-08")).toBe(1);
  });

  it("stays silent on any other day", () => {
    expect(anniversaryYears("2021-03-15", "2026-03-16")).toBeNull();
    expect(anniversaryYears("2021-03-15", "2026-04-15")).toBeNull();
  });

  it("celebrates EVERY year, not just the round ones", () => {
    // Требование пользователя: третий и седьмой год — такой же повод, как пятый.
    for (const years of [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 13, 17]) {
      expect(anniversaryYears(`${2026 - years}-06-10`, "2026-06-10"), `${years}`).toBe(years);
    }
  });

  it("does not celebrate the hire day itself", () => {
    // Ноль лет — это день приёма, а не годовщина.
    expect(anniversaryYears("2026-09-08", "2026-09-08")).toBeNull();
  });

  it("moves a 29 February hire date to the 28th in a common year", () => {
    expect(anniversaryYears("2020-02-29", "2026-02-28")).toBe(6);
    expect(anniversaryYears("2020-02-29", "2028-02-29")).toBe(8);
  });

  it("ignores an empty or broken date", () => {
    expect(anniversaryYears(null, "2026-03-15")).toBeNull();
    expect(anniversaryYears("когда-то", "2026-03-15")).toBeNull();
  });
});

describe("yearsLabel", () => {
  it("declines Russian and Polish by the real rules", () => {
    expect(yearsLabel(1, "ru")).toBe("1 год");
    expect(yearsLabel(2, "ru")).toBe("2 года");
    expect(yearsLabel(5, "ru")).toBe("5 лет");
    expect(yearsLabel(11, "ru")).toBe("11 лет");
    expect(yearsLabel(21, "ru")).toBe("21 год");
    expect(yearsLabel(1, "pl")).toBe("1 rok");
    expect(yearsLabel(3, "pl")).toBe("3 lata");
    expect(yearsLabel(12, "pl")).toBe("12 lat");
  });

  it("handles the simple languages and the Romanian «de»", () => {
    expect(yearsLabel(1, "de")).toBe("1 Jahr");
    expect(yearsLabel(2, "de")).toBe("2 Jahre");
    expect(yearsLabel(1, "en")).toBe("1 year");
    expect(yearsLabel(7, "en")).toBe("7 years");
    expect(yearsLabel(1, "ro")).toBe("1 an");
    expect(yearsLabel(5, "ro")).toBe("5 ani");
    expect(yearsLabel(20, "ro")).toBe("20 de ani");
    expect(yearsLabel(5, "tr")).toBe("5 yıl");
  });
});
