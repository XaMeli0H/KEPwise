import { describe, expect, it } from "vitest";
import { personalfragebogenGaps, type PfbEmployee } from "./personalfragebogen-gaps";

// Выдуманные люди: ни одного значения из настоящего бланка.
const bare: PfbEmployee = {
  full_name: "",
  first_name: "",
  last_name: "",
  employee_code: null,
  job_role: "driver",
  employment_type: "unknown",
  address_street: "",
  address_postal_code: "",
  address_city: "",
  birth_name: "",
  birth_place: "",
  gender: null,
  nationality: null,
  birth_date: null,
  social_security_number: "",
  tax_id: "",
  health_insurance: "",
  private_insured: false,
  iban: "",
  employed_since: null,
  internship_started_on: null,
  weekly_hours: null,
  vacation_days_per_year: null,
  other_employment: null,
  other_employment_marginal: null,
  probation: null,
  probation_months: null,
  children_count: null,
};

const full: PfbEmployee = {
  ...bare,
  full_name: "Erika Beispiel",
  first_name: "Erika",
  last_name: "Beispiel",
  employment_type: "full_time",
  address_street: "Musterweg 3",
  address_postal_code: "10115",
  address_city: "Berlin",
  gender: "w",
  nationality: "DE",
  birth_date: "1990-02-03",
  social_security_number: "12030290B123",
  tax_id: "12345678901",
  health_insurance: "AOK Nordost",
  iban: "DE02120300000000202051",
  employed_since: "2025-04-01",
  weekly_hours: 40,
  vacation_days_per_year: 24,
  other_employment: false,
};

const fields = (g: ReturnType<typeof personalfragebogenGaps>) =>
  g === "agency" ? [] : g.map((x) => x.field);

describe("personalfragebogenGaps", () => {
  it("голый сотрудник: всё, что ждёт бухгалтер, в списке", () => {
    const g = fields(personalfragebogenGaps(bare, { severe_disability: null }, { legal_name: "" }));
    for (const f of [
      "name", "address_street", "address_postal_code", "address_city", "birth_date",
      "social_security_number", "tax_id", "health_insurance", "iban", "employed_since",
      "employment_type", "weekly_hours", "vacation_days_per_year", "nationality",
      "severe_disability", "other_employment", "company_legal_name",
    ]) {
      expect(g).toContain(f);
    }
  });

  it("пустая SV-Nr.: ещё место рождения и пол, но не Geburtsname", () => {
    const g = fields(personalfragebogenGaps(bare, { severe_disability: null }, { legal_name: "" }));
    expect(g).toContain("birth_place");
    expect(g).toContain("gender");
    expect(g).not.toContain("birth_name");
  });

  it("SV-Nr. есть: место рождения и пол не требуются", () => {
    const g = fields(
      personalfragebogenGaps({ ...bare, social_security_number: "12030290B123" }, { severe_disability: null }, { legal_name: "" }),
    );
    expect(g).not.toContain("birth_place");
    expect(g).not.toContain("gender");
  });

  it("privat versichert: Krankenkasse текстом не требуется — PDF печатает «privat versichert»", () => {
    const priv = fields(
      personalfragebogenGaps({ ...full, health_insurance: "", private_insured: true }, { severe_disability: false }, {
        legal_name: "X GmbH",
      }),
    );
    expect(priv).not.toContain("health_insurance");
    const gkv = fields(
      personalfragebogenGaps({ ...full, health_insurance: "", private_insured: false }, { severe_disability: false }, {
        legal_name: "X GmbH",
      }),
    );
    expect(gkv).toContain("health_insurance");
  });

  it("health скрыт (провайдер): пункта Schwerbehindert нет", () => {
    const g = fields(personalfragebogenGaps(bare, "hidden", { legal_name: "" }));
    expect(g).not.toContain("severe_disability");
  });

  it("Leiharbeitnehmer агентства — не считаем, «agency»", () => {
    expect(personalfragebogenGaps({ ...bare, employment_type: "borrowed" }, { severe_disability: null }, { legal_name: "" })).toBe(
      "agency",
    );
  });

  it("всё заполнено — пустой список", () => {
    expect(personalfragebogenGaps(full, { severe_disability: false }, { legal_name: "Beispiel Logistik GmbH" })).toEqual([]);
  });

  it("имя только в full_name (старые записи) — не пробел: форма его разберёт", () => {
    const g = fields(
      personalfragebogenGaps({ ...full, first_name: "", last_name: "", full_name: "Erika Beispiel" }, { severe_disability: false }, {
        legal_name: "X GmbH",
      }),
    );
    expect(g).not.toContain("name");
  });

  it("у пункта есть ключ словаря и якорь поля формы", () => {
    const g = personalfragebogenGaps(bare, { severe_disability: null }, { legal_name: "" });
    if (g === "agency") throw new Error("unexpected");
    const tax = g.find((x) => x.field === "tax_id")!;
    expect(tax).toMatchObject({ key: "taxId", anchor: "tax_id" });
    expect(g.find((x) => x.field === "name")!.anchor).toBe("last_name");
    // Строка из одних пробелов — тоже пусто.
    const g2 = fields(personalfragebogenGaps({ ...full, address_city: "  " }, { severe_disability: false }, { legal_name: " " }));
    expect(g2).toEqual(["address_city", "company_legal_name"]);
  });
});
