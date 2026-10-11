import { describe, expect, it } from "vitest";
import { capFirst, dayIndexLabel, dayNum, dayShort, daysLabel, monthTitle } from "./format";

const DAYS = ["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19"];

describe("format — подписи дней", () => {
  it("день и дата по локали, без сдвига пояса", () => {
    expect(dayShort("2026-09-14", "de")).toBe("Mo");
    expect(dayShort("2026-09-14", "ru")).toBe("пн");
    expect(dayNum("2026-09-14", "de")).toBe("14.09.");
    expect(dayNum("2026-09-14", "ru")).toBe("14.09");
  });
  it("диапазон дней: один, подряд, с пропуском (лист на стену)", () => {
    expect(daysLabel(["2026-09-17"], "de")).toBe("Do");
    expect(daysLabel(["2026-09-17", "2026-09-18", "2026-09-19"], "de")).toBe("Do–Sa");
    // Дни не подряд — перечислением, а не тире (выбор дней в плане, 25.09).
    expect(daysLabel(["2026-09-14", "2026-09-16"], "de")).toBe("Mo, Mi");
    expect(daysLabel(["2026-09-16", "2026-09-14", "2026-09-15"], "de")).toBe("Mo–Mi");
    expect(daysLabel(["2026-09-14", "2026-09-16", "2026-09-17"], "de")).toBe("Mo, Mi, Do");
    expect(dayIndexLabel([0, 1, 2], DAYS)).toBe("Mo–Mi");
    expect(dayIndexLabel([2, 0], DAYS)).toBe("Mo, Mi");
    expect(dayIndexLabel([], DAYS)).toBe("");
  });
});

describe("monthTitle — заголовок месячного листа", () => {
  it("месяц и год во всех шести локалях: первая буква заглавная, без «г.»", () => {
    expect(monthTitle("2026-10", "ru")).toBe("Октябрь 2026");
    expect(monthTitle("2026-10", "de")).toBe("Oktober 2026");
    expect(monthTitle("2026-10", "en")).toBe("October 2026");
    expect(monthTitle("2026-10", "ro")).toBe("Octombrie 2026");
    expect(monthTitle("2026-10", "tr")).toBe("Ekim 2026");
    expect(monthTitle("2026-10", "pl")).toBe("Październik 2026");
  });
  it("заглавная только первая буква — остальное не трогается", () => {
    for (const locale of ["ru", "de", "en", "ro", "tr", "pl"]) {
      const title = monthTitle("2026-03", locale);
      expect(title).toMatch(/ 2026$/);
      expect(title.slice(1)).toBe(title.slice(1).toLowerCase());
      expect(title).not.toMatch(/г\.|Г\./);
    }
    // Январь на стыке лет — год тот, что в адресе.
    expect(monthTitle("2027-01", "ru")).toBe("Январь 2027");
  });
});

describe("capFirst — подпись пункта из строчного ключа", () => {
  it("первая буква заглавная по правилам локали, остальное как есть", () => {
    expect(capFirst("отпуск", "ru")).toBe("Отпуск");
    expect(capFirst("за свой счёт", "ru")).toBe("За свой счёт");
    expect(capFirst("Frei", "ru")).toBe("Frei");
    expect(capFirst("unbezahlt", "de")).toBe("Unbezahlt");
    // Турецкая i — с точкой.
    expect(capFirst("izin", "tr")).toBe("İzin");
    expect(capFirst("ücretsiz", "tr")).toBe("Ücretsiz");
    expect(capFirst("", "ru")).toBe("");
  });
});
