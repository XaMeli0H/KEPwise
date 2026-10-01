// Поля анкеты в карточке (215): зависимые поля и чужие значения.
import { describe, expect, it } from "vitest";
import { formatAddress, normalizePersonnelFields, parseTriState, readPersonnelFields, triStateValue } from "./personnel-fields";

const form = (v: Record<string, string>) => (name: string) => v[name] ?? "";

describe("зависимые поля обнуляются", () => {
  it("месяцы Probezeit — только при Probezeit «да»", () => {
    expect(readPersonnelFields(form({ probation: "yes", probation_months: "6" }))).toMatchObject({
      probation: true,
      probation_months: 6,
    });
    expect(readPersonnelFields(form({ probation: "no", probation_months: "6" }))).toMatchObject({
      probation: false,
      probation_months: null,
    });
    expect(readPersonnelFields(form({ probation: "", probation_months: "3" }))).toMatchObject({
      probation: null,
      probation_months: null,
    });
  });

  it("geringfügig — только при второй работе «да»", () => {
    expect(readPersonnelFields(form({ other_employment: "yes", other_employment_marginal: "yes" }))).toMatchObject({
      other_employment: true,
      other_employment_marginal: true,
    });
    expect(readPersonnelFields(form({ other_employment: "no", other_employment_marginal: "yes" }))).toMatchObject({
      other_employment: false,
      other_employment_marginal: null,
    });
    expect(readPersonnelFields(form({ other_employment_marginal: "no" }))).toMatchObject({
      other_employment: null,
      other_employment_marginal: null,
    });
  });

  it("вызов мимо формы: зависимое чистится, только если передан главный флаг", () => {
    expect(normalizePersonnelFields({ probation: false, probation_months: 4 })).toEqual({
      probation: false,
      probation_months: null,
    });
    expect(normalizePersonnelFields({ probation_months: 4 })).toEqual({ probation_months: 4 });
    expect(normalizePersonnelFields({ other_employment: null })).toEqual({
      other_employment: null,
      other_employment_marginal: null,
    });
  });
});

describe("чужие значения — «не указано», не отказ", () => {
  it("пол, страна, часы, месяцы", () => {
    expect(normalizePersonnelFields({ gender: "x" })).toEqual({ gender: null });
    expect(normalizePersonnelFields({ gender: "d" })).toEqual({ gender: "d" });
    expect(normalizePersonnelFields({ nationality: " ro " })).toEqual({ nationality: "RO" });
    expect(normalizePersonnelFields({ nationality: "Rumänien" })).toEqual({ nationality: null });
    expect(normalizePersonnelFields({ weekly_hours: 120 })).toEqual({ weekly_hours: 80 });
    expect(normalizePersonnelFields({ weekly_hours: 38.55 })).toEqual({ weekly_hours: 38.6 });
    expect(normalizePersonnelFields({ weekly_hours: "40" })).toEqual({ weekly_hours: null });
    expect(normalizePersonnelFields({ probation: true, probation_months: 9 })).toEqual({ probation: true, probation_months: 6 });
  });

  it("пустые поля формы — пустые строки и null, а не ноль", () => {
    expect(readPersonnelFields(form({}))).toEqual({
      address_street: "",
      address_postal_code: "",
      address_city: "",
      birth_name: "",
      birth_place: "",
      gender: null,
      nationality: null,
      weekly_hours: null,
      probation: null,
      probation_months: null,
      other_employment: null,
      other_employment_marginal: null,
    });
    expect(readPersonnelFields(form({ weekly_hours: "0" })).weekly_hours).toBe(0);
  });

  it("зарубежный PLZ не отбрасывается — это подсказка, а не проверка", () => {
    expect(readPersonnelFields(form({ address_postal_code: "300001" })).address_postal_code).toBe("300001");
  });
});

describe("мелочи", () => {
  it("да/нет/не указано туда и обратно", () => {
    for (const v of [true, false, null]) expect(parseTriState(triStateValue(v))).toBe(v);
  });

  it("адрес одной строкой", () => {
    expect(formatAddress({ address_street: "Oststr. 18", address_postal_code: "07548", address_city: "Gera" })).toBe(
      "Oststr. 18, 07548 Gera",
    );
    expect(formatAddress({ address_street: "", address_postal_code: "", address_city: "Gera" })).toBe("Gera");
    expect(formatAddress({ address_street: "", address_postal_code: "", address_city: "" })).toBe("");
  });
});
