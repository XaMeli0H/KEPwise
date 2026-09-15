import { describe, expect, it } from "vitest";
import { easterSunday, holidaysBetween, publicHolidays, resolveFederalState } from "./holidays";

describe("easterSunday", () => {
  it("совпадает с календарём на 2024–2027", () => {
    expect(easterSunday(2024)).toEqual({ month: 3, day: 31 });
    expect(easterSunday(2025)).toEqual({ month: 4, day: 20 });
    expect(easterSunday(2026)).toEqual({ month: 4, day: 5 });
    expect(easterSunday(2027)).toEqual({ month: 3, day: 28 });
  });
});

describe("publicHolidays", () => {
  const be = publicHolidays(2026, "BE");
  const by = publicHolidays(2026, "BY");
  const sn = publicHolidays(2026, "SN");

  it("общие для всех: Новый год, Карфрайтаг, Пасхальный понедельник, 1 мая, Вознесение, Троица, 3 октября, Рождество", () => {
    for (const d of ["2026-01-01", "2026-04-03", "2026-04-06", "2026-05-01", "2026-05-14", "2026-05-25", "2026-10-03", "2026-12-25", "2026-12-26"]) {
      expect(be.has(d), d).toBe(true);
      expect(by.has(d), d).toBe(true);
    }
    expect(be.get("2026-05-14")).toBe("ascension");
  });

  it("Берлин: 8 марта есть, Fronleichnam и Allerheiligen нет", () => {
    expect(be.get("2026-03-08")).toBe("womensDay");
    expect(be.has("2026-06-04")).toBe(false);
    expect(be.has("2026-11-01")).toBe(false);
    expect(be.size).toBe(10);
  });

  it("Бавария: Heilige Drei Könige, Fronleichnam, Allerheiligen; без Reformationstag и 8 марта", () => {
    expect(by.get("2026-01-06")).toBe("epiphany");
    expect(by.get("2026-06-04")).toBe("corpusChristi");
    expect(by.get("2026-11-01")).toBe("allSaints");
    expect(by.has("2026-10-31")).toBe(false);
    expect(by.has("2026-03-08")).toBe(false);
    // Mariä Himmelfahrt в Баварии только в католических общинах — не включаем.
    expect(by.has("2026-08-15")).toBe(false);
  });

  it("Саксония: Buß- und Bettag — среда перед 23 ноября", () => {
    expect(sn.get("2026-11-18")).toBe("repentance");
    expect(publicHolidays(2025, "SN").get("2025-11-19")).toBe("repentance");
    expect(publicHolidays(2027, "SN").get("2027-11-17")).toBe("repentance");
    expect(sn.get("2026-10-31")).toBe("reformation");
  });
});

describe("holidaysBetween / resolveFederalState", () => {
  it("без земли праздников нет — считаем как раньше", () => {
    expect(holidaysBetween(2026, 2027, null).size).toBe(0);
  });

  it("два года подряд — оба Новых года", () => {
    const h = holidaysBetween(2026, 2027, "BE");
    expect(h.has("2026-01-01")).toBe(true);
    expect(h.has("2027-01-01")).toBe(true);
  });

  it("своя земля локации важнее земли компании; чужой код — ничего", () => {
    expect(resolveFederalState({ federal_state: "BY" }, { federal_state: "BE" })).toBe("BY");
    expect(resolveFederalState({ federal_state: null }, { federal_state: "BE" })).toBe("BE");
    expect(resolveFederalState({ federal_state: "XX" }, null)).toBeNull();
    expect(resolveFederalState(null, null)).toBeNull();
  });
});
