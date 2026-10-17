import { describe, expect, it } from "vitest";
import {
  EMPLOYEE_FILL_COLUMNS,
  employeeFillKept,
  employeeFillPatch,
  indexEmployeeCards,
  isEmptyCardValue,
  matchEmployeeCard,
  type EmployeeCard,
} from "./employee-fill";
import { employeeUpdatePatch } from "./insert-values";
import type { EmployeeCandidate } from "./schema";

// Короткая карточка, как её заводит владелец новой фирмы под доступ: имя и почта.
// Остальное — умолчания схемы.
const shortCard: EmployeeCard = {
  id: "e1",
  full_name: "Anna Schmidt",
  employee_code: null,
  archived_at: null,
  user_id: null,
  email: "anna@firma.de",
  phone: null,
  birth_date: null,
  address_street: null,
  address_postal_code: null,
  address_city: null,
  employment_type: "unknown",
  job_role: "driver",
  is_flex: false,
  vacation_prorated: true,
  licence_categories: [],
  probation: null,
  probation_months: null,
};

const fileRow: EmployeeCandidate = {
  full_name: "Schmidt Anna",
  email: "other@firma.de",
  phone: "+49 170 1234567",
  birth_date: "1990-05-01",
  address_street: "Hauptstr. 1",
  address_postal_code: "10115",
  address_city: "Berlin",
  employment_type: "mini_job",
  job_role: "office",
  is_flex: true,
  licence_categories: "B, C1E",
};

describe("employeeFillPatch", () => {
  it("fills only the empty fields of the card and never overwrites a filled one", () => {
    const patch = employeeFillPatch(shortCard, fileRow, "Schmidt Anna");
    expect(patch).toMatchObject({
      phone: "+49 170 1234567",
      birth_date: "1990-05-01",
      address_street: "Hauptstr. 1",
      address_postal_code: "10115",
      address_city: "Berlin",
      // «не указано» — пустота, дописывается
      employment_type: "mini_job",
      licence_categories: ["B", "C1E"],
    });
    // Почта в карточке есть — файл её не трогает; должность и флаг уже стоят.
    expect(patch).not.toHaveProperty("email");
    expect(patch).not.toHaveProperty("job_role");
    expect(patch).not.toHaveProperty("is_flex");
    // Имя — ключ совпадения, а не поле для записи.
    expect(patch).not.toHaveProperty("full_name");
  });

  it("writes nothing for empty cells of the file", () => {
    const patch = employeeFillPatch(shortCard, { full_name: "Anna Schmidt", phone: "  ", birth_date: "" }, "Anna Schmidt");
    expect(patch).toEqual({});
  });

  it("returns nothing when the card already holds everything the file brings", () => {
    const full: EmployeeCard = { ...shortCard, phone: "+49 1", birth_date: "1980-01-01" };
    expect(employeeFillPatch(full, { full_name: "Anna Schmidt", phone: "+49 2", birth_date: "1990-05-01" }, "Anna Schmidt")).toEqual({});
  });

  it("never touches identity, account, archive or photo columns", () => {
    const patch = employeeFillPatch(
      { ...shortCard, email: null },
      { ...fileRow, record_id: "x", tour_number: "6402", vehicle_ref: "B-KW 1" },
      "Anna Schmidt",
    );
    for (const k of ["id", "organization_id", "user_id", "archived_at", "photo_path", "full_name", "tour_number", "vehicle_ref", "record_id"]) {
      expect(patch).not.toHaveProperty(k);
    }
    // Почты в карточке нет — дописывается.
    expect(patch.email).toBe("other@firma.de");
  });

  it("fills the empty contact e-mail of a card that has an account (login e-mail lives on the account)", () => {
    const patch = employeeFillPatch({ ...shortCard, email: null, user_id: "u1" }, fileRow, "Anna Schmidt");
    expect(patch.email).toBe("other@firma.de");
    expect(patch).not.toHaveProperty("user_id");
  });

  it("takes the address only as a whole, when the card has none of it", () => {
    const patch = employeeFillPatch({ ...shortCard, address_city: "Potsdam" }, fileRow, "Anna Schmidt");
    expect(patch).not.toHaveProperty("address_street");
    expect(patch).not.toHaveProperty("address_postal_code");
    expect(patch).not.toHaveProperty("address_city");
  });

  it("fills probation months only under a resulting «yes»", () => {
    const row = { full_name: "Anna Schmidt", probation: true, probation_months: 6 };
    expect(employeeFillPatch(shortCard, row, "Anna Schmidt")).toMatchObject({ probation: true, probation_months: 6 });
    // В карточке стоит «нет» — месяцы из файла рядом с ним были бы ложью.
    expect(employeeFillPatch({ ...shortCard, probation: false }, row, "Anna Schmidt")).toEqual({});
  });

  it("covers every column the import can write (new column cannot be forgotten silently)", () => {
    const everything: EmployeeCandidate = {
      full_name: "A B", first_name: "A", last_name: "B", employee_code: "17", phone: "1", email: "a@b.de",
      employed_since: "2020-01-01", internship_started_on: "2019-01-01", employment_type: "full_time",
      job_role: "office", address_street: "S", address_postal_code: "1", address_city: "C",
      birth_name: "X", birth_place: "Y", gender: "m", nationality: "DE", weekly_hours: 40,
      probation: true, probation_months: 6, other_employment: true, other_employment_marginal: true,
      birth_date: "1990-01-01", is_flex: true, extra_km: 0, vacation_days_per_year: 26,
      vacation_prorated: false, tax_id: "12345678901", social_security_number: "12345678A123",
      health_insurance: "AOK", personengruppe: "101", iban: "DE89370400440532013000",
      children_count: 1, licence_categories: "B", licence_country: "DE", notes: "n",
    };
    const written = Object.keys(employeeUpdatePatch(everything, "A B")).filter((k) => k !== "full_name");
    for (const k of written) expect(EMPLOYEE_FILL_COLUMNS as readonly string[]).toContain(k);
  });
});

describe("employeeFillKept", () => {
  it("lists file fields the card keeps because it already holds something else", () => {
    const kept = employeeFillKept({ ...shortCard, address_city: "Potsdam" }, fileRow, "Anna Schmidt");
    // Почта и должность в карточке другие; адрес отсеян целиком (в карточке есть город).
    expect(kept).toEqual(expect.arrayContaining(["email", "job_role", "is_flex", "address_street", "address_city"]));
    expect(kept).not.toContain("phone"); // его допишут
  });

  it("does not list a field whose value is the same", () => {
    expect(employeeFillKept(shortCard, { full_name: "Anna Schmidt", email: " ANNA@firma.de " }, "Anna Schmidt")).toEqual([]);
  });
});

describe("isEmptyCardValue", () => {
  it("treats null, blank, empty list and «unknown» employment as empty; false and 0 as filled", () => {
    expect(isEmptyCardValue("phone", null)).toBe(true);
    expect(isEmptyCardValue("phone", " ")).toBe(true);
    expect(isEmptyCardValue("licence_categories", [])).toBe(true);
    expect(isEmptyCardValue("employment_type", "unknown")).toBe(true);
    expect(isEmptyCardValue("job_role", "unknown")).toBe(false);
    expect(isEmptyCardValue("is_flex", false)).toBe(false);
    expect(isEmptyCardValue("extra_km", 0)).toBe(false);
  });
});

describe("matchEmployeeCard", () => {
  const cards: EmployeeCard[] = [
    shortCard,
    { id: "e2", full_name: "Ion Popescu", employee_code: "17", archived_at: null, user_id: null },
    { id: "e3", full_name: "Ion Popescu", employee_code: null, archived_at: null, user_id: null },
    { id: "e4", full_name: "Old Driver", employee_code: null, archived_at: "2026-01-01", user_id: null },
    { id: "e5", full_name: "Mara Ionescu", employee_code: "22", archived_at: null, user_id: null },
  ];
  const index = indexEmployeeCards(cards);

  it("finds one card by name in any word order or by employee code", () => {
    expect(matchEmployeeCard(index, { full_name: "SCHMIDT anna" })).toMatchObject({ kind: "one", card: { id: "e1" } });
    expect(matchEmployeeCard(index, { full_name: "Ionescu Mara", employee_code: "22" })).toMatchObject({ kind: "one", card: { id: "e5" } });
  });

  it("is ambiguous for namesakes without a number, and the number tells namesakes apart", () => {
    expect(matchEmployeeCard(index, { full_name: "Ion Popescu" })).toEqual({ kind: "ambiguous" });
    expect(matchEmployeeCard(index, { full_name: "Ion Popescu", employee_code: "17" })).toMatchObject({ kind: "one", card: { id: "e2" } });
  });

  it("is a conflict when the number belongs to a card of another name (code-only match)", () => {
    // Чужая нумерация или опечатка: IBAN «Neu Mensch» не должен уехать к Mara.
    expect(matchEmployeeCard(index, { full_name: "Neu Mensch", employee_code: "22" })).toEqual({ kind: "conflict" });
    // Имя ведёт к одной карточке, номер — к другой.
    expect(matchEmployeeCard(index, { full_name: "Anna Schmidt", employee_code: "22" })).toEqual({ kind: "conflict" });
  });

  it("is a conflict when the name matches a card that carries a different number", () => {
    expect(matchEmployeeCard(index, { full_name: "Mara Ionescu", employee_code: "99" })).toEqual({ kind: "conflict" });
    // Номера у карточки нет — номер файла её дополнит, это не конфликт.
    expect(matchEmployeeCard(index, { full_name: "Anna Schmidt", employee_code: "99" })).toMatchObject({ kind: "one", card: { id: "e1" } });
  });

  it("reports an archived card instead of filling it", () => {
    expect(matchEmployeeCard(index, { full_name: "Old Driver" })).toMatchObject({ kind: "archived" });
  });

  it("returns none for a new person", () => {
    expect(matchEmployeeCard(index, { full_name: "Neu Mensch" })).toEqual({ kind: "none" });
  });
});

describe("labels for «в карточке другое»", () => {
  it("every fillable column has a column of the employees sheet (its label is shown in the preview)", async () => {
    const { templateSheet } = await import("./template-schema");
    const keys = new Set(templateSheet("employees")!.columns.map((c) => c.key));
    expect(EMPLOYEE_FILL_COLUMNS.filter((c) => !keys.has(c))).toEqual([]);
  });
});
