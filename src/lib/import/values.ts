// src/lib/import/values.ts — как читается значение одной ячейки шаблона.
// Модуль общий для сервера и браузера: разбор файла и правка опечатки прямо в
// предпросмотре обязаны понимать значение ОДИНАКОВО, иначе исправленная строка
// уедет в базу не такой, какой её видел человек. Поэтому здесь нет ни exceljs,
// ни обращений к сети — только чистые функции.
import { wordsFor } from "./value-words";
import {
  isValidIban,
  isValidSvNumber,
  isValidTaxId,
  normalizeIban,
  normalizeSvNumber,
  normalizeTaxId,
  isValidPersonengruppe,
  normalizePersonengruppe,
} from "@/lib/personnel/ids";
import { isValidLicenceCountry, normalizeLicenceCountry } from "@/lib/personnel/licence";
import { BASE_MAKES, BASE_MODELS, type TemplateColumn } from "./template-schema";

/** Значение ячейки в том виде, в каком его отдаёт Excel или поле ввода. */
export type Raw = string | number | boolean | Date | null;

export const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Ключ сравнения написаний: без регистра, пробелов и дефисов. Объявлен здесь, а
 * не рядом с использованием: словари ниже строятся на нём при загрузке модуля.
 */
export const spellingKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export function isEmpty(raw: Raw): boolean {
  return raw == null || (typeof raw === "string" && raw.trim() === "");
}

/** «187.430» → 187430, «1.234,56» → 1234.56, «9,4» → 9.4, «187 430 km» → 187430. */
export function parseNumber(raw: Raw): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  const head = s.match(/^[-+]?[\d.,\s ]+/);
  if (!head) return null;
  // Хвост допускаем только как единицу измерения («km», «l», «€»), не как текст.
  const tail = s.slice(head[0].length).trim();
  if (tail && !/^[\p{L}%€/.²³ ]{1,12}$/u.test(tail)) return null;

  let core = head[0].replace(/[\s ]/g, "");
  const dots = core.includes(".");
  const commas = core.includes(",");
  if (dots && commas) {
    // Разделитель дробной части — тот, что стоит правее.
    const decimal = core.lastIndexOf(",") > core.lastIndexOf(".") ? "," : ".";
    const thousands = decimal === "," ? "." : ",";
    core = core.split(thousands).join("").replace(decimal, ".");
  } else if (commas) {
    core = core.replace(",", ".");
  } else if (dots) {
    // Точка перед ровно тремя цифрами — разделитель тысяч («187.430»),
    // иначе дробная часть («12.5»).
    const thousands = /^[-+]?\d{1,3}(\.\d{3})+$/.test(core);
    if (thousands) core = core.split(".").join("");
  }
  const n = Number(core);
  return Number.isFinite(n) ? n : null;
}


function iso(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** Дату принимаем и как значение Excel, и как «15.03.2021» / «15/03/2021». */
export function parseDate(raw: Raw): string | null {
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  if (typeof raw === "number") {
    // Серийная дата Excel: отсчёт от 30.12.1899.
    const ms = Date.UTC(1899, 11, 30) + raw * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) return iso(+isoMatch[1], +isoMatch[2], +isoMatch[3]);
  const dmy = s.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})$/);
  if (dmy) {
    const year = +dmy[3];
    return iso(year < 100 ? 2000 + year : year, +dmy[2], +dmy[1]);
  }
  return null;
}


const TRUE_WORDS = new Set(["true", "wahr", "x", "✓", "✔", "1", "ja", "yes"]);
const FALSE_WORDS = new Set(["false", "falsch", "0", "-", "no", "nein"]);
for (const w of wordsFor("yes")) TRUE_WORDS.add(norm(w));
for (const w of wordsFor("no")) FALSE_WORDS.add(norm(w));

/** «Ja» / «да» / «x» / 1 → true. Пусто → null (поле просто не заполнено). */
export function parseBool(raw: Raw): boolean | null {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  if (typeof raw !== "string") return null;
  const s = norm(raw);
  if (!s) return null;
  if (TRUE_WORDS.has(s)) return true;
  if (FALSE_WORDS.has(s)) return false;
  return null;
}


/** Подпись значения в любой из 6 локалей или каноническое значение. */
export function enumLookup(col: TemplateColumn): Map<string, string> {
  const map = new Map<string, string>();
  for (const o of [...(col.options ?? []), ...(col.accepts ?? [])]) {
    map.set(norm(o.value), o.value);
    if (o.labelKey) for (const w of wordsFor(o.labelKey)) map.set(norm(w), o.value);
  }
  return map;
}

/** Расстояние Левенштейна — сколько правок отделяет одно слово от другого. */
function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = prev[j];
      prev[j] = Math.min(
        prev[j] + 1,
        prev[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = current;
    }
  }
  return prev[b.length];
}

/** Слова для сверки написания: всё название целиком и его первое слово. */
function spellingTokens(values: string[]): string[] {
  const out = new Set<string>();
  for (const v of values) {
    out.add(spellingKey(v));
    const [first] = v.split(/[\s-]+/);
    if (first) out.add(spellingKey(first));
  }
  return [...out];
}

const MAKE_TOKENS = spellingTokens(BASE_MAKES);
const MODEL_TOKENS = spellingTokens(BASE_MODELS);
/** Короткие слова не проверяем: у них любая опечатка «похожа» на другое слово. */
const MIN_SPELL_LENGTH = 5;

/**
 * Написано почти как знакомая марка, но не так? Скорее опечатка. Незнакомое
 * название опечаткой НЕ считаем — справочник заведомо неполный.
 */
function misspelled(value: string, tokens: string[]): boolean {
  const key = spellingKey(value);
  if (key.length < MIN_SPELL_LENGTH || tokens.includes(key)) return false;
  return tokens.some((token) => token.length >= MIN_SPELL_LENGTH && distance(key, token) <= 2);
}

/**
 * Похоже на опечатку? Значение всё равно берём — человек решит сам, но в
 * предпросмотре получит указание на конкретную ячейку. Проверяем только то,
 * в чём уверены: контрольная сумма IBAN, длина VIN, форматы кадровых номеров.
 */
export function looksWrong(key: string, value: string | number | boolean): boolean {
  if (typeof value === "boolean") return false;
  const text = String(value).trim();
  if (!text) return false;
  switch (key) {
    // Проверки ждут канонический вид — нормализуем ровно как форма карточки.
    case "iban":
      return !isValidIban(normalizeIban(text));
    case "licence_country":
    // Гражданство (215) — тот же код ISO-2 и та же причина: «Rumänien» не
    // угадываем (обрезка дала бы «RU»), а подсвечиваем ячейку.
    case "nationality":
      return !isValidLicenceCountry(normalizeLicenceCountry(text));
    case "probation_months":
      // Ограничение схемы (1..6, 215) — карточка приводит молча, файл подсвечивает.
      return typeof value === "number" && (value < 1 || value > 6 || !Number.isInteger(value));
    case "weekly_hours":
      return typeof value === "number" && (value < 0 || value > 80);
    case "children_count":
      // Ограничение в схеме (0..20) уронило бы всю строку с сырым текстом
      // «violates check constraint» вместо подсветки ячейки.
      return !/^\d{1,2}$/.test(text) || Number(text) > 20;
    case "extra_km":
      // Ограничение схемы (0..500, миграция 159) уронило бы всю строку сырым
      // «violates check constraint» — как когда-то у числа детей. Лучше
      // подсветить ячейку и дать человеку решить.
      return typeof value === "number" && (value < 0 || value > 500);
    case "tax_id":
      return !isValidTaxId(normalizeTaxId(text));
    case "social_security_number":
      return !isValidSvNumber(normalizeSvNumber(text));
    case "personengruppe":
      return text !== "" && !isValidPersonengruppe(normalizePersonengruppe(text));
    case "vin":
      // VIN всегда 17 знаков, без I, O и Q — их путают с единицей и нулём.
      return !/^[A-HJ-NPR-Z0-9]{17}$/i.test(text.replace(/\s+/g, ""));
    case "phone":
      return /[A-Za-zА-Яа-я]/.test(text);
    case "email":
      // Почта без собаки или с пробелом — это не почта, а заметка в чужой
      // колонке. Строгую проверку адреса не делаем: живые адреса бывают
      // причудливыми, а отвергнуть настоящий хуже, чем пропустить странный.
      return !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text);
    case "year":
      return typeof value === "number" && (value < 1950 || value > new Date().getFullYear() + 1);
    case "current_odometer":
      return typeof value === "number" && value > 2_000_000;
    case "vacation_days_per_year":
      // Тридцать дней — щедрый договор, шестьдесят — предел воображения.
      // Больше означает опечатку: «1.234» из немецкой записи разбирается в 1234.
      return typeof value === "number" && (value < 0 || value > 60);
    case "first_name":
    case "last_name":
      // Имя целиком строчными — небрежность при копировании. Заглавными не
      // придираемся: в немецких и румынских документах так пишут фамилии.
      return /\p{Ll}/u.test(text) && text === text.toLocaleLowerCase();
    case "make":
      return misspelled(text, MAKE_TOKENS);
    case "model":
      return misspelled(text, MODEL_TOKENS);
    default:
      return false;
  }
}


const KNOWN_SPELLING: Record<string, Map<string, string>> = {
  make: new Map(BASE_MAKES.map((v) => [spellingKey(v), v])),
  model: new Map(BASE_MODELS.map((v) => [spellingKey(v), v])),
};

/**
 * Приводит текст к принятому виду там, где вид однозначен: госномер и VIN —
 * всегда прописными, известную марку или модель подтягиваем к её обычному
 * написанию («ford» → «Ford»). Имена людей НЕ трогаем: «van der Berg» и
 * «O'Brien» — не ошибки, а выправленное имя человека выглядит оскорбительно.
 */
export function canonicalText(key: string, value: string): string {
  if (key === "plate_number" || key === "vehicle_ref" || key === "vin") {
    return value.toUpperCase();
  }
  const known = KNOWN_SPELLING[key]?.get(spellingKey(value));
  return known ?? value;
}

/**
 * Делит составное имя для выгрузки, когда в карточке заполнено только оно.
 * Режем по ПЕРВОМУ пробелу: составные фамилии («van der Berg») должны остаться
 * целыми, а разбирать их правильно всё равно некому — если что, человек поправит
 * в файле, для того выгрузка и нужна.
 */
export function splitFullName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { first: "", last: "" };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

/** Разобранное значение ячейки: пусто, значение или «прочитать не смог». */
export type Coerced = { value?: string | number | boolean; error?: true };

/** Единственное место, где решается, чем стало содержимое ячейки. */
export function coerceCell(col: TemplateColumn, raw: Raw): Coerced {
  if (isEmpty(raw)) return {};
  switch (col.type) {
    case "text":
      // Google Sheets превращает «15.07.2026» в заметке в дату; String(Date)
      // писал в базу «Wed Jul 15 2026 00:00:00 GMT+0000 (…)». Дата в текстовой
      // колонке — это дата словами: 2026-07-15.
      // Ячейка «9:37» из Excel приходит Date на эпохе (1899-12-30): берём время, а не дату.
      if (raw instanceof Date && raw.getUTCFullYear() <= 1900) {
        const pad = (n: number) => String(n).padStart(2, "0");
        return { value: canonicalText(col.key, `${pad(raw.getUTCHours())}:${pad(raw.getUTCMinutes())}`) };
      }
      if (raw instanceof Date) return { value: canonicalText(col.key, raw.toISOString().slice(0, 10)) };
      return { value: canonicalText(col.key, String(raw).trim()) };
    case "number": {
      const n = parseNumber(raw);
      return n == null ? { error: true } : { value: n };
    }
    case "date": {
      const d = parseDate(raw);
      return d == null ? { error: true } : { value: d };
    }
    case "bool": {
      const b = parseBool(raw);
      return b == null ? { error: true } : { value: b };
    }
    default: {
      const value = enumLookup(col).get(norm(String(raw)));
      return value == null ? { error: true } : { value };
    }
  }
}
