// Поля анкеты (Personalfragebogen, 215) в карточке сотрудника: разбор формы и
// приведение значений перед записью. Без I/O — проверяется тестом.
//
// Schwerbehinderung сюда НЕ входит: это данные ст. 9, у них своё действие
// (employee-health.ts) и своё право — только «Кадры».
import { normalizeLicenceCountry } from "@/lib/personnel/licence";
import { parseFormNumber } from "@/lib/personnel/card-form";

export type Gender = "m" | "w" | "d";
export const GENDERS: readonly Gender[] = ["m", "w", "d"];

export type PersonnelFields = {
  address_street: string;
  address_postal_code: string;
  address_city: string;
  birth_name: string;
  birth_place: string;
  gender: Gender | null;
  nationality: string | null;
  /** 0–80 часов, шаг 0,1 (numeric(4,1) из 210); null — не указано. */
  weekly_hours: number | null;
  probation: boolean | null;
  /** 1–6; только при probation === true. */
  probation_months: number | null;
  other_employment: boolean | null;
  /** Только при other_employment === true. */
  other_employment_marginal: boolean | null;
};

/** «Да / нет / не указано» из селекта формы: "yes" | "no" | "". */
export function parseTriState(raw: string): boolean | null {
  const s = raw.trim().toLowerCase();
  if (s === "yes" || s === "true" || s === "1") return true;
  if (s === "no" || s === "false" || s === "0") return false;
  return null;
}

/** Обратно — значение селекта. */
export function triStateValue(v: boolean | null | undefined): "" | "yes" | "no" {
  return v === true ? "yes" : v === false ? "no" : "";
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const bool = (v: unknown) => (v === true || v === false ? v : null);

/**
 * Приводит переданные поля к тому, что примет база. Действие зовут и мимо
 * формы: чужое значение — «не указано», а не отказ всей карточке (как с
 * `licence_country`). Зависимые поля обнуляются здесь же: месяцы Probezeit
 * без Probezeit и «geringfügig» без второй работы — мусор, который потом
 * печатался бы в анкете.
 *
 * Пропущенный ключ в результат не попадает (не трогаем колонку). Зависимое
 * поле чистится, только если передан и его главный флаг.
 */
export function normalizePersonnelFields(input: Partial<Record<keyof PersonnelFields, unknown>>): Partial<PersonnelFields> {
  const out: Partial<PersonnelFields> = {};
  const has = (k: keyof PersonnelFields) => Object.prototype.hasOwnProperty.call(input, k);
  for (const k of ["address_street", "address_postal_code", "address_city", "birth_name", "birth_place"] as const) {
    if (has(k)) out[k] = text(input[k]);
  }
  if (has("gender")) out.gender = GENDERS.includes(input.gender as Gender) ? (input.gender as Gender) : null;
  if (has("nationality")) {
    const code = normalizeLicenceCountry(text(input.nationality));
    out.nationality = code.length === 2 ? code : null;
  }
  if (has("weekly_hours")) {
    const n = input.weekly_hours;
    out.weekly_hours =
      typeof n === "number" && Number.isFinite(n) ? Math.min(80, Math.max(0, Math.round(n * 10) / 10)) : null;
  }
  if (has("probation")) out.probation = bool(input.probation);
  if (has("probation_months")) {
    const n = input.probation_months;
    out.probation_months =
      typeof n === "number" && Number.isFinite(n) ? Math.min(6, Math.max(1, Math.round(n))) : null;
  }
  if (has("probation") && out.probation !== true) out.probation_months = null;
  if (has("other_employment")) out.other_employment = bool(input.other_employment);
  if (has("other_employment_marginal")) out.other_employment_marginal = bool(input.other_employment_marginal);
  if (has("other_employment") && out.other_employment !== true) out.other_employment_marginal = null;
  return out;
}

/** Поля анкеты из формы карточки или формы «Добавить сотрудника». */
export function readPersonnelFields(read: (name: string) => string): PersonnelFields {
  const hours = read("weekly_hours");
  const months = read("probation_months");
  return normalizePersonnelFields({
    address_street: read("address_street"),
    address_postal_code: read("address_postal_code"),
    address_city: read("address_city"),
    birth_name: read("birth_name"),
    birth_place: read("birth_place"),
    gender: read("gender") || null,
    nationality: read("nationality"),
    weekly_hours: hours ? parseFormNumber(hours) : null,
    probation: parseTriState(read("probation")),
    probation_months: months ? parseFormNumber(months) : null,
    other_employment: parseTriState(read("other_employment")),
    other_employment_marginal: parseTriState(read("other_employment_marginal")),
  }) as PersonnelFields;
}

/** Адрес одной строкой для показа: «Oststr. 18, 07548 Gera». */
export function formatAddress(e: Pick<PersonnelFields, "address_street" | "address_postal_code" | "address_city">): string {
  const place = [e.address_postal_code, e.address_city].filter(Boolean).join(" ");
  return [e.address_street, place].filter(Boolean).join(", ");
}
