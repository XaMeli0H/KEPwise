// Разбор значений листа штрафов из файла фирмы. Чистая логика, без I/O.
//
// Фирмы годами вели штрафы в таблице свободным текстом: «Geschwindigkeits-
// überschreitung (17 km/h)», «Privat Bezahlt am 08.02.22», «kW BL 420»,
// «Deutzer R.». Здесь — только узнавание: что значит текст. Привязка к машине,
// сотруднику и дате письма — в вызывающем коде. Правила — спек
// docs/superpowers/specs/2026-10-26-fines-import-design.md § 6.0–6.3.
// Неузнанное не отбрасываем, а возвращаем с признаком — человек увидит в предпросмотре.
import { parseAmount } from "@/lib/insurance/amount";
import { normRef } from "@/lib/import/duplicates";
import { nameRefKeys } from "@/lib/import/name-keys";
import { parseDate } from "@/lib/import/values";
import { LOCALES, t } from "@/lib/i18n/messages";
import type { FineKind } from "@/types/database";

/** Единая нормализация для сравнения: регистр, диакритика, ß, пробелы. */
function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ── Нарушение ────────────────────────────────────────────────────────────

// Признаки вида нарушения (уже без диакритики). Порядок не важен: вид
// определяет позиция первого совпадения в тексте, а не место в таблице.
const VIOLATION_PATTERNS: Array<[Exclude<FineKind, "other">, RegExp]> = [
  ["speed", /geschwindigkeit|\d\s*km ?\/ ?h/], // скорость: «Überschreitung» одна не в счёт (Höchstparkdauer)
  ["parking", /park|abschlepp/], // парковка и эвакуация
  ["phone", /handy|telefon|elektronisch|gera(?:e)?t/], // телефон в руках
  ["red_light", /rot ?licht|rote ampel/], // красный свет
  ["distance", /abstand/], // дистанция
];

// Связки «и ещё что-то»: «… u …», «+ …», «x2» — текст распознан не целиком.
const VIOLATION_CONNECTOR = /(?:^|\s)(?:u|und|&)(?:\s|$)|\+|\bx\s?\d/;

export type ParsedViolation = {
  kind: FineKind;
  secondaryKind: FineKind | null;
  speedExcessKmh: number | null;
  fullyRecognized: boolean;
};

export function parseViolation(text: string): ParsedViolation {
  const s = fold(text ?? "");
  const hits = VIOLATION_PATTERNS.map(([kind, re]) => ({ kind, pos: s.search(re) }))
    .filter((h) => h.pos >= 0)
    .sort((a, b) => a.pos - b.pos);
  const kmh = s.match(/(\d+(?:[.,]\d+)?)\s*km ?\/ ?h/);
  const speedExcessKmh = hits.some((h) => h.kind === "speed") && kmh ? Number(kmh[1].replace(",", ".")) : null;
  const kind: FineKind = hits[0]?.kind ?? "other";
  return {
    kind,
    secondaryKind: hits[1]?.kind ?? null,
    speedExcessKmh,
    fullyRecognized: hits.length > 0 && !VIOLATION_CONNECTOR.test(s),
  };
}

// ── Статус ───────────────────────────────────────────────────────────────

export type FineStatusOutcome = "received" | "forwarded" | "paid" | "paid_by_driver" | "appealed";
export type ParsedFineStatus = { outcome: FineStatusOutcome; dateFromText: string | null; recognized: boolean };

/** Ключи словаря с подписями статусов нашего шаблона. «paid_by_driver» добавит задача с ключом fineTplPaidByDriver. */
export const STATUS_LABEL_KEYS: Record<Exclude<FineStatusOutcome, "paid_by_driver">, string> = {
  received: "fineStReceived",
  forwarded: "fineForwarded",
  paid: "finePaid",
  appealed: "fineAppealed",
};

// Подписи нашего шаблона во всех локалях → исход (выгрузили и загрузили обратно).
let labelTable: Map<string, FineStatusOutcome> | null = null; // строим при первом обращении
function statusLabelTable(): Map<string, FineStatusOutcome> {
  if (labelTable) return labelTable;
  const map = new Map<string, FineStatusOutcome>();
  for (const [outcome, key] of Object.entries(STATUS_LABEL_KEYS)) {
    for (const locale of LOCALES) map.set(fold(t(locale, key)), outcome as FineStatusOutcome);
  }
  labelTable = map;
  return map;
}

const NOT_PAID = /\b(?:nicht|un)\s*bezah|\boffen\b/; // «unbezahlt», «noch nicht bezahlt», «offen» — оплаты не было
const NO_STATUS = /^(?:[?-]*|warten|bearbeitung)$/; // пусто, «?», «-», ждём ответа
const STATUS_PAID = /bezah?lt|bezhlt|ubernommen|erledigt/; // оплачен (с опечатками)
const STATUS_PRIVATE = /privat/; // оплатил сам водитель
const STATUS_APPEALED = /einspruch|anwalt|widerspruch/; // обжалован
const STATUS_FORWARDED = /versandt|weitergeleitet|umschr|e-?mail|(?:^|[^a-z])av(?:[^a-z]|$)/; // ушло дальше
const STATUS_DATE = /\bam\s+(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})\b/; // «… am 11.07.2022»

export function parseFineStatus(text: string): ParsedFineStatus {
  const s = fold(String(text ?? ""));
  const done = (outcome: FineStatusOutcome, recognized = true): ParsedFineStatus => {
    const m = s.match(STATUS_DATE);
    return { outcome, dateFromText: m ? parseFineDate(`${m[1]}.${m[2]}.${m[3]}`) : null, recognized };
  };
  if (NO_STATUS.test(s)) return { outcome: "received", dateFromText: null, recognized: true };
  const label = statusLabelTable().get(s);
  if (label) return { outcome: label, dateFromText: null, recognized: true };
  if (NOT_PAID.test(s)) return { outcome: "received", dateFromText: null, recognized: false };
  if (STATUS_PAID.test(s)) return done(STATUS_PRIVATE.test(s) ? "paid_by_driver" : "paid");
  if (STATUS_APPEALED.test(s)) return done("appealed");
  if (STATUS_FORWARDED.test(s)) return done("forwarded");
  if (STATUS_PRIVATE.test(s)) return done("paid_by_driver"); // одно «Privat» фирмы пишут про оплату водителем
  return { outcome: "received", dateFromText: null, recognized: false };
}

// ── Время, дата, сумма ───────────────────────────────────────────────────

const pad2 = (n: number) => String(n).padStart(2, "0");

/** «HH:MM» из ячейки времени: Date Excel, доля суток, «9:37», «13:22-13:30». Непонятное — в заметку. */
export function parseOccurredTime(raw: unknown): { time: string; note: string | null } {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return { time: "00:00", note: null };
    return { time: `${pad2(raw.getUTCHours())}:${pad2(raw.getUTCMinutes())}`, note: null };
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return { time: "00:00", note: null };
    const minutes = Math.round((raw - Math.floor(raw)) * 1440) % 1440;
    return { time: `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`, note: null };
  }
  const text = String(raw ?? "").trim();
  if (!text) return { time: "00:00", note: null };
  const m = text.split("-")[0].trim().match(/^(\d{1,2}):(\d{2})\b/);
  if (m && +m[1] < 24 && +m[2] < 60) return { time: `${pad2(+m[1])}:${m[2]}`, note: null };
  return { time: "00:00", note: text };
}

/** Дата из ячейки: Date, серийное число Excel или текст с мусором вроде «08..11.2021», «15.02.2022`». */
export function parseFineDate(raw: unknown): string | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : parseDate(raw);
  if (typeof raw === "number") return parseDate(raw);
  if (typeof raw !== "string") return null;
  const clean = raw
    .replace(/[`'’´‘]/g, "")
    .replace(/\s*\.\s*/g, ".") // «15. 02. 2022»
    .replace(/\.{2,}/g, ".")
    .replace(/\.$/, "") // «15.02.2022.»
    .trim();
  return clean ? parseDate(clean) : null;
}

const NO_AMOUNT = /^(?:[?\-–]*|fragebogen)$/; // «суммы пока нет», это не заметка

/** Сумма штрафа: число — сумма; «?», «Fragebogen», «-», пусто — нет суммы; иной текст — в заметку. */
export function parseFineAmount(raw: unknown): { amount: number | null; note: string | null } {
  if (raw === null || raw === undefined) return { amount: null, note: null };
  const text = String(raw).trim();
  if (NO_AMOUNT.test(fold(text))) return { amount: null, note: null };
  const amount = parseAmount(text);
  return amount !== null ? { amount, note: null } : { amount: null, note: text };
}

// ── Номер машины, имена, форма собственности ─────────────────────────────

/** Ключ сравнения номера: верх. регистр, только латинские буквы и цифры, умляуты → A/O/U. */
export function plateKey(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/Ä/g, "A")
    .replace(/Ö/g, "O")
    .replace(/Ü/g, "U")
    .replace(/[^A-Z0-9]/g, "");
}

const upperFolded = (s: string) => fold(s).toUpperCase();

/** Фамилия «Dinu-Razvan» ищут и по последней части — в письмах пишут то целиком, то «Razvan». */
function surnameVariants(surname: string): string[] {
  const parts = surname.split("-").filter(Boolean);
  const all = [normRef(surname)];
  if (parts.length > 1) all.push(normRef(parts[parts.length - 1]));
  return all;
}

/** Ключи имени водителя из файла: как у сотрудников плюс «ФАМИЛИЯ|И» для «Deutzer R.» / «R. Deutzer». */
export function driverNameKeys(raw: string): string[] {
  const name = upperFolded(raw).replace(/,/g, " ").trim();
  const keys = new Set<string>(nameRefKeys(name));
  const words = name.split(/\s+/).filter(Boolean);
  const initialAt = words.findIndex((w) => /^[A-Z]\.?$/.test(w));
  if (words.length > 1 && initialAt >= 0) {
    const initial = words[initialAt][0];
    const surname = words.filter((_, i) => i !== initialAt).join(" ");
    for (const s of surnameVariants(surname)) keys.add(`${s}|${initial}`);
  }
  return [...keys];
}

/** Ключи сотрудника той же формы, что у driverNameKeys, — чтобы «Deutzer R.» нашёл Rudolf Deutzer. */
export function employeeNameKeys(firstName: string, lastName: string, fullName: string): string[] {
  const keys = new Set<string>([...nameRefKeys(upperFolded(fullName)), ...nameRefKeys(upperFolded(`${firstName} ${lastName}`))]);
  const initial = upperFolded(firstName).charAt(0);
  const last = upperFolded(lastName).trim();
  if (initial && last) for (const s of surnameVariants(last)) keys.add(`${s}|${initial}`);
  return [...keys].filter((k) => k && k !== "|");
}

/** Название фирмы без формы собственности: «Sigma Logistik UG (haftungsbeschränkt)» → «Sigma Logistik». */
export function stripLegalForm(name: string): string {
  return name
    .replace(/\(\s*haftungsbeschr[aä]nkt\s*\)/gi, " ")
    .replace(/&\s*co\.?/gi, " ")
    .replace(/(^|[\s,])(?:gmbh|ug|ohg|kg|ag)(?=$|[\s,.])/gi, "$1 ")
    .replace(/(^|[\s,])e\.\s?k\.?(?=$|[\s,])/gi, "$1 ")
    .replace(/\s+/g, " ")
    .replace(/[\s,]+$/, "")
    .trim();
}
