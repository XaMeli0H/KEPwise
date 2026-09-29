// Чистая логика кадровых номеров сотрудника: Steuer-ID, номер социального
// страхования и IBAN. Нормализация + проверка формата, без I/O.
//
// BIC убран 10.09.2026 по отзыву кадровой службы: для SEPA внутри ЕС банк
// определяется по IBAN, отдельного смысла в нём нет.
//
// Пустая строка везде считается валидной: поле необязательное, «не заполнено»
// — это не ошибка ввода. Вызывающий сам решает, требовать ли значение.

/** Steuer-ID хранится цифрами: пользователь вправе вводить с любыми разделителями. */
export function normalizeTaxId(raw: string): string {
  return raw.replace(/\D/g, "");
}

/** Identifikationsnummer — ровно 11 цифр (контрольную сумму не проверяем). */
export function isValidTaxId(value: string): boolean {
  if (!value) return true;
  return /^\d{11}$/.test(value);
}

/** Читаемый вид Steuer-ID: «12 345 678 901». Другая длина — как есть. */
export function formatTaxId(value: string): string {
  const m = /^(\d{2})(\d{3})(\d{3})(\d{3})$/.exec(value);
  return m ? `${m[1]} ${m[2]} ${m[3]} ${m[4]}` : value;
}

/** SV-номер хранится без разделителей, буква фамилии — заглавная. */
export function normalizeSvNumber(raw: string): string {
  return raw.replace(/[^0-9a-zA-Z]/g, "").toUpperCase();
}

const SV_PATTERN = /^(\d{2})(\d{6})([A-Z])(\d{3})$/;

/**
 * Sozialversicherungsnummer (она же Rentenversicherungsnummer): 2 цифры области,
 * 6 цифр даты рождения, буква фамилии, 2 цифры серии и контрольная цифра.
 */
export function isValidSvNumber(value: string): boolean {
  if (!value) return true;
  return SV_PATTERN.test(value);
}

/** Читаемый вид SV-номера: «12 190555 M 123». Неразобранное значение — как есть. */
export function formatSvNumber(value: string): string {
  const m = SV_PATTERN.exec(value);
  return m ? `${m[1]} ${m[2]} ${m[3]} ${m[4]}` : value;
}

export function normalizeIban(raw: string): string {
  return raw.replace(/\s/g, "").toUpperCase();
}

// Длина IBAN по стране — для стран, откуда реально приходят сотрудники и банки.
// Страны вне списка проверяются только структурой и контрольной суммой.
const IBAN_LENGTH: Record<string, number> = {
  AD: 24, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18,
  EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HR: 21, HU: 28, IE: 22,
  IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24, MT: 31,
  NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, RS: 22, SE: 24, SI: 19, SK: 24,
  SM: 27, TR: 26, UA: 29,
};

/** Остаток по модулю 97 для строки IBAN, побуквенно — без BigInt. */
function mod97(value: string): number {
  let remainder = 0;
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    const part = code >= 65 && code <= 90 ? String(code - 55) : ch;
    for (const digit of part) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }
  }
  return remainder;
}

/**
 * IBAN по ISO 13616: структура, длина по стране и контрольная сумма mod-97.
 * Именно mod-97 ловит одну переставленную или опечатанную цифру — ошибку,
 * которая иначе уводит зарплату на чужой счёт.
 */
export function isValidIban(value: string): boolean {
  if (!value) return true;
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(value)) return false;
  const expected = IBAN_LENGTH[value.slice(0, 2)];
  if (expected && value.length !== expected) return false;
  return mod97(value.slice(4) + value.slice(0, 4)) === 1;
}

/** Читаемый вид IBAN: группы по четыре символа. */
export function formatIban(value: string): string {
  return value.replace(/(.{4})(?=.)/g, "$1 ");
}

export type PersonalIds = {
  tax_id: string;
  social_security_number: string;
  health_insurance: string;
  iban: string;
  /** Personengruppenschlüssel из Lohnabrechnung (3 цифры); null — не указан. */
  personengruppe: string | null;
};

/** Personengruppenschlüssel, которые предлагаем в карточке (DEÜV). */
export const PERSONENGRUPPEN = ["101", "102", "103", "105", "106", "109", "110", "190", "000"] as const;

export function normalizePersonengruppe(raw: string | null | undefined): string | null {
  const v = String(raw ?? "").replace(/\s+/g, "");
  if (v === "") return null;
  // Слово («Minijob») — как есть: проверка его подсветит. Раньше из него
  // вырезались буквы, оно проходило как пустое, и строка импорта падала на
  // ограничении схемы (прогон этапа 7, 29.09).
  if (!/^\d+$/.test(v)) return v;
  // Excel отдаёт «000» числом 0, «101» — числом: ведущие нули возвращаем.
  return v.length < 3 ? v.padStart(3, "0") : v;
}

export function isValidPersonengruppe(value: string | null): boolean {
  return value === null || /^[0-9]{3}$/.test(value);
}

/**
 * Разбор блока кадровых номеров из формы: нормализованные значения и общий вердикт.
 * Живёт здесь, а не в server action: серверный файл экспортирует только async-действия,
 * да и проверять разбор тестами проще без I/O.
 */
export function parsePersonalIds(formData: FormData): { values: PersonalIds; valid: boolean } {
  const read = (name: string) => String(formData.get(name) ?? "");
  const values: PersonalIds = {
    tax_id: normalizeTaxId(read("tax_id")),
    social_security_number: normalizeSvNumber(read("social_security_number")),
    health_insurance: read("health_insurance").trim(),
    iban: normalizeIban(read("iban")),
    personengruppe: normalizePersonengruppe(read("personengruppe")),
  };
  const valid =
    isValidTaxId(values.tax_id) &&
    isValidSvNumber(values.social_security_number) &&
    isValidIban(values.iban) &&
    isValidPersonengruppe(values.personengruppe);
  return { values, valid };
}

/** Ровно те четыре колонки, что составляют блок кадровых номеров. */
const PERSONAL_ID_KEYS = [
  "tax_id",
  "social_security_number",
  "health_insurance",
  "iban",
  "personengruppe",
] as const;

/**
 * Фильтр на границе server action. Действие экспортировано с `"use server"`,
 * значит его зовут и мимо формы — произвольным HTTP-запросом. Тип `PersonalIds`
 * в рантайме не существует, поэтому `Object.assign(patch, input.personal_ids)`
 * позволял записать в карточку ЛЮБУЮ колонку: `user_id` (связка с учётной
 * записью, закрытая админским гардом с 2FA), `archived_at`, `is_active`.
 *
 * Отсюда белый список: всё, чего в нём нет, до базы не доходит.
 */
export function pickPersonalIds(value: unknown): Partial<PersonalIds> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const src = value as Record<string, unknown>;
  const out: Partial<PersonalIds> = {};
  for (const key of PERSONAL_ID_KEYS) {
    const v = src[key];
    if (typeof v === "string") (out as Record<string, string | null>)[key] = v;
    else if (v === null && key === "personengruppe") out.personengruppe = null;
  }
  return out;
}

/**
 * Серверная проверка блока номеров на границе действия (ночной аудит 27.09,
 * L12): `setEmployeeDetails` зовут и мимо формы, а браузерная проверка
 * снимается подделанным запросом. Белый список (pickPersonalIds), затем та же
 * нормализация и те же правила, что у формы; незаданный ключ не трогаем.
 */
export function checkPersonalIdsPatch(value: unknown): { values: Partial<PersonalIds>; valid: boolean } {
  const picked = pickPersonalIds(value) ?? {};
  const values: Partial<PersonalIds> = {};
  if (picked.tax_id !== undefined) values.tax_id = normalizeTaxId(picked.tax_id);
  if (picked.social_security_number !== undefined) {
    values.social_security_number = normalizeSvNumber(picked.social_security_number);
  }
  if (picked.health_insurance !== undefined) values.health_insurance = picked.health_insurance.trim();
  if (picked.iban !== undefined) values.iban = normalizeIban(picked.iban);
  if (picked.personengruppe !== undefined) values.personengruppe = normalizePersonengruppe(picked.personengruppe);
  const valid =
    isValidTaxId(values.tax_id ?? "") &&
    isValidSvNumber(values.social_security_number ?? "") &&
    isValidIban(values.iban ?? "") &&
    isValidPersonengruppe(values.personengruppe ?? null);
  return { values, valid };
}
