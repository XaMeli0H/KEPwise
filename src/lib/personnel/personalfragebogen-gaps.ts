// src/lib/personnel/personalfragebogen-gaps.ts — чего не хватает бухгалтеру.
//
// Personalfragebogen (спек 01.10, «Блок Personalfragebogen в карточке»): блок
// карточки перечисляет графы, без которых Lohnbüro не заведёт человека в DATEV.
// Скачать PDF можно и с пробелами — неполная анкета нормальный сценарий,
// бухгалтер допишет. Список лишь говорит, что дописывать придётся.
//
// Чистая функция: ни базы, ни прав. Кто вообще видит список и Schwerbehinderung,
// решает вызывающий (карточка), передавая health = "hidden" провайдеру.
import type { Employee } from "@/types/database";

/** Поля сотрудника, по которым строятся анкета и список пробелов. */
export type PfbEmployee = Pick<
  Employee,
  | "full_name"
  | "first_name"
  | "last_name"
  | "employee_code"
  | "job_role"
  | "employment_type"
  | "address_street"
  | "address_postal_code"
  | "address_city"
  | "birth_name"
  | "birth_place"
  | "gender"
  | "nationality"
  | "birth_date"
  | "social_security_number"
  | "tax_id"
  | "health_insurance"
  | "private_insured"
  | "iban"
  | "employed_since"
  | "internship_started_on"
  | "vacation_days_per_year"
  | "other_employment"
  | "other_employment_marginal"
  | "probation"
  | "probation_months"
  | "children_count"
> & {
  weekly_hours: number | null;
};

/** Идентификатор графы — стабильный, на нём стоят тесты и якоря. */
export type PfbGapField =
  | "name"
  | "address_street"
  | "address_postal_code"
  | "address_city"
  | "birth_date"
  | "social_security_number"
  | "tax_id"
  | "health_insurance"
  | "iban"
  | "employed_since"
  | "employment_type"
  | "weekly_hours"
  | "vacation_days_per_year"
  | "nationality"
  | "severe_disability"
  | "other_employment"
  | "birth_place"
  | "gender"
  | "company_legal_name";

/**
 * Пункт списка: `key` — ключ словаря с названием графы, `anchor` — id поля
 * формы карточки (`/employees/<id>?edit=1#<anchor>`). Два исключения: Schwer-
 * behinderung правится не в форме, а в самом блоке (`#severe_disability`), и
 * название фирмы — в Marktzugang (блок ставит ссылку туда, якоря нет).
 */
export type PfbGap = { field: PfbGapField; key: string; anchor: string };

const blank = (s: string | null | undefined) => !s || !s.trim();

/**
 * Имя и фамилия так же, как их разбирает форма карточки: у старых записей
 * first_name/last_name пустые, но есть full_name — форма покажет его разобранным,
 * и PDF напечатает то же самое. Пробелом это не считается.
 */
export function pfbNameParts(e: Pick<Employee, "full_name" | "first_name" | "last_name">): { first: string; last: string } {
  const parts = (e.full_name ?? "").trim().split(/\s+/).filter(Boolean);
  return {
    first: (e.first_name ?? "").trim() || parts[0] || "",
    last: (e.last_name ?? "").trim() || parts.slice(1).join(" ") || "",
  };
}

/**
 * Список пробелов в порядке спека. `"agency"` — Leiharbeitnehmer агентства
 * (`borrowed`): зарплату ему считает Verleiher, пробелы не считаем вовсе.
 *
 * Tätigkeit в списке не появляется: `job_role` не бывает пустым (check в БД,
 * значение по умолчанию). Geburtsname — только подсказка в форме: у многих он
 * совпадает с фамилией, и требовать его значило бы врать о пробеле.
 */
export function personalfragebogenGaps(
  e: PfbEmployee,
  health: { severe_disability: boolean | null } | "hidden",
  company: { legal_name: string },
): PfbGap[] | "agency" {
  if (e.employment_type === "borrowed") return "agency";
  const out: PfbGap[] = [];
  const add = (field: PfbGapField, key: string, anchor: string = field) => out.push({ field, key, anchor });

  const name = pfbNameParts(e);
  if (!name.first || !name.last) add("name", "name", name.last ? "first_name" : "last_name");
  if (blank(e.address_street)) add("address_street", "addressStreet");
  if (blank(e.address_postal_code)) add("address_postal_code", "postalCode");
  if (blank(e.address_city)) add("address_city", "addressCity");
  if (!e.birth_date) add("birth_date", "birthDate");
  const noSv = blank(e.social_security_number);
  if (noSv) add("social_security_number", "socialSecurityNumber");
  if (blank(e.tax_id)) add("tax_id", "taxId");
  // Privat versichert — Kasse текстом не нужна: лист печатает «privat versichert».
  if (blank(e.health_insurance) && !e.private_insured) add("health_insurance", "healthInsurance");
  if (blank(e.iban)) add("iban", "ibanLabel");
  if (!e.employed_since) add("employed_since", "employedSince");
  if (e.employment_type === "unknown") add("employment_type", "employmentType");
  if (e.weekly_hours == null) add("weekly_hours", "weeklyHoursShort");
  if (e.vacation_days_per_year == null) add("vacation_days_per_year", "vacationEntitlement");
  if (!e.nationality) add("nationality", "nationality");
  // Провайдеру графа закрыта (ст. 9 DSGVO): не «не указано», а «не видно».
  if (health !== "hidden" && health.severe_disability == null) add("severe_disability", "severeDisability");
  if (e.other_employment == null) add("other_employment", "otherEmployment");
  // Без SV-Nr. Rentenversicherung выдаёт номер по месту рождения и полу —
  // поэтому бланк просит их именно «nur bei fehlender Versicherungs-Nr.».
  if (noSv) {
    if (blank(e.birth_place)) add("birth_place", "birthPlace");
    if (!e.gender) add("gender", "genderLabel");
  }
  if (blank(company.legal_name)) add("company_legal_name", "pfbGapCompanyLegalName", "");
  return out;
}
