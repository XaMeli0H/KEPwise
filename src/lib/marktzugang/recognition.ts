// src/lib/marktzugang/recognition.ts — ИИ-распознавание пакета документов
// Marktzugang (этап 3, спек § 10): схема ответа модели, нормализация, раскладка
// страниц, сопоставление касс и Geschäftsführer. No I/O.
//
// Модель предлагает — человек подтверждает (Р6): всё, что здесь получилось,
// ложится в реестр со статусом «проверить», в сроки не идёт до подтверждения.
// Поэтому нормализация консервативная: сомнительное — в null, а не угадывается.
import type { HealthInsurer, MaDocType } from "@/types/database";

/** Нет подходящего типа в справочнике. */
export const UNKNOWN_TYPE = "UNKNOWN";

/** Порог уверенности (правило R-G2): ниже — повтор на модели посильнее и «проверить». */
export const MIN_CONFIDENCE = 0.8;

/** Больше страниц — отказ: цена и время одного вызова. */
export const MAX_PAGES = 40;

/** Сырые поля документа от модели (tool `report_documents`). */
export type RawRecognizedDoc = {
  doc_type?: unknown;
  page_from?: unknown;
  page_to?: unknown;
  issuer_name?: unknown;
  issued_on?: unknown;
  valid_until?: unknown;
  addressee_name?: unknown;
  addressee_address?: unknown;
  insurer_name?: unknown;
  gemeinde?: unknown;
  person_name?: unknown;
  employee_count?: unknown;
  betriebsnummer?: unknown;
  register_number?: unknown;
  reference_number?: unknown;
  lohnsumme_eur?: unknown;
  tax_types?: unknown;
  has_arrears?: unknown;
  has_entries?: unknown;
  contributions_paid?: unknown;
  original_only?: unknown;
  signed?: unknown;
  payments_late?: unknown;
  tax_penalties?: unknown;
  legal_form_text?: unknown;
  directors?: unknown;
  unreadable?: unknown;
  confidence?: unknown;
  note?: unknown;
};

/** Распознанные поля, которые храним в `ma_documents.extracted` (для этапа 4 — сверок). */
export type ExtractedFields = {
  addressee_name?: string;
  addressee_address?: string;
  insurer_name?: string;
  person_name?: string;
  employee_count?: number;
  betriebsnummer?: string;
  register_number?: string;
  reference_number?: string;
  lohnsumme_eur?: number;
  tax_types?: string[];
  has_arrears?: boolean;
  has_entries?: boolean;
  contributions_paid?: boolean;
  original_only?: boolean;
  signed?: boolean;
  /** Steuerbescheinigung: платежи/декларации «überwiegend verspätet» (R-D2). */
  payments_late?: boolean;
  /** Steuerbescheinigung: штрафы/производства за 36 месяцев (R-D3). */
  tax_penalties?: boolean;
  /** Правовая форма, как напечатана («GmbH») — R-C5. */
  legal_form_text?: string;
  /** Geschäftsführer из выписки HRA — R-E10. */
  directors?: string[];
  /** ИИ считает скан нечитаемым/обрезанным — R-G1 (до подтверждения). */
  unreadable?: boolean;
  note?: string;
};

/** Правовые формы, где фирма — это сам владелец (Einzelunternehmen, e.K.). */
const SOLE_PROPRIETOR_FORMS = new Set(["einzel", "ek"]);

/** Фирма — индивидуальный предприниматель: справка «на владельца» и есть справка фирмы. */
export function isSoleProprietor(legalFormCode: string | null | undefined): boolean {
  return SOLE_PROPRIETOR_FORMS.has(legalFormCode ?? "");
}

/**
 * Вид документа с поправкой на правовую форму фирмы (05.10, Sigma Spedition Inh.).
 * У Einzelunternehmen Finanzamt выписывает Bescheinigung in Steuersachen на владельца —
 * это справка САМОЙ фирмы (STEUER_FA), а не «gesetzlicher Vertreter»: та нужна только
 * юрлицам (каталог 208, условие legal_person), требует выбрать Geschäftsführer, которого
 * у ИП нет, — и документ нельзя было подтвердить вовсе.
 */
export function docTypeForCompany(docType: string, legalFormCode: string | null | undefined): string {
  return docType === "STEUER_FA_VERTRETER" && isSoleProprietor(legalFormCode) ? "STEUER_FA" : docType;
}

export type RecognizedDoc = {
  /** Код справочника или UNKNOWN. */
  docType: string;
  pageFrom: number;
  pageTo: number;
  issuerName: string;
  issuedOn: string | null;
  validUntil: string | null;
  gemeinde: string | null;
  confidence: number;
  fields: ExtractedFields;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function str(v: unknown, max: number): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : undefined;
}

function int(v: unknown, min: number, max: number): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[^\d.-]/g, "")) : NaN;
  return Number.isFinite(n) && Number.isInteger(n) && n >= min && n <= max ? n : undefined;
}

function num(v: unknown, min: number, max: number): number | undefined {
  const n = typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 100) / 100 : undefined;
}

function bool(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

/**
 * Дата документа: только настоящая календарная дата в разумном окне. Дата
 * выдачи из будущего — ошибка чтения. Нижняя граница выдачи — 1950: бессрочные
 * бумаги (Gewerbeanmeldung, старая § 36) бывают и тридцатилетними, а окно
 * «15 лет» выбрасывало их дату и ставило «ок» без кнопки (QA этапа 3).
 */
export function cleanDate(v: unknown, today: string, kind: "issued" | "until"): string | null {
  if (typeof v !== "string" || !DATE_RE.test(v.trim())) return null;
  const d = v.trim();
  const t = Date.parse(`${d}T00:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== d) return null;
  const [y] = today.split("-").map(Number);
  const [dy] = d.split("-").map(Number);
  if (kind === "issued") return d <= today && dy >= 1950 ? d : null;
  return dy >= y - 15 && dy <= y + 20 ? d : null;
}

/**
 * Ответ модели → документы пакета. Страницы раскладываются заново:
 * - неизвестные коды типов → UNKNOWN;
 * - диапазоны обрезаются по числу страниц, пересечения режутся в пользу
 *   предыдущего документа;
 * - страницы, которые модель ни к чему не отнесла (продолжение, страница только
 *   с Datenschutzhinweis), присоединяются к предыдущему документу, а в начале
 *   пакета — к следующему: отдельного документа из них не делаем (ТЗ § 12).
 */
export function normalizeRecognition(
  raw: unknown,
  opts: { pageCount: number; typeCodes: ReadonlySet<string>; today: string },
): RecognizedDoc[] {
  const list = Array.isArray((raw as { documents?: unknown })?.documents)
    ? ((raw as { documents: unknown[] }).documents as RawRecognizedDoc[])
    : [];
  const pages = Math.max(1, opts.pageCount);
  const docs: RecognizedDoc[] = [];
  for (const r of list) {
    if (typeof r !== "object" || r === null) continue;
    const from = int(r.page_from, 1, pages);
    let to = int(r.page_to, 1, pages) ?? from;
    if (from === undefined) continue;
    if (to === undefined || to < from) to = from;
    const code = typeof r.doc_type === "string" && opts.typeCodes.has(r.doc_type) ? r.doc_type : UNKNOWN_TYPE;
    const conf = typeof r.confidence === "number" && r.confidence >= 0 && r.confidence <= 1 ? r.confidence : 0.5;
    const taxTypes = Array.isArray(r.tax_types)
      ? r.tax_types.filter((x): x is string => typeof x === "string" && ["USt", "LSt", "GewSt", "ESt", "KSt"].includes(x))
      : undefined;
    const addressee = splitAddressee(str(r.addressee_name, 200), str(r.addressee_address, 300));
    const fields: ExtractedFields = {
      addressee_name: addressee.name,
      addressee_address: addressee.address,
      insurer_name: str(r.insurer_name, 200),
      person_name: str(r.person_name, 200),
      employee_count: int(r.employee_count, 0, 100000),
      betriebsnummer: str(r.betriebsnummer, 20)?.replace(/\s/g, ""),
      register_number: str(r.register_number, 60),
      reference_number: str(r.reference_number, 60),
      lohnsumme_eur: num(r.lohnsumme_eur, 0, 1e10),
      tax_types: taxTypes?.length ? [...new Set(taxTypes)] : undefined,
      has_arrears: bool(r.has_arrears),
      has_entries: bool(r.has_entries),
      contributions_paid: bool(r.contributions_paid),
      original_only: bool(r.original_only),
      signed: bool(r.signed),
      payments_late: bool(r.payments_late),
      tax_penalties: bool(r.tax_penalties),
      legal_form_text: str(r.legal_form_text, 60),
      directors: Array.isArray(r.directors)
        ? r.directors.map((x) => str(x, 120)).filter((x): x is string => Boolean(x)).slice(0, 10)
        : undefined,
      unreadable: bool(r.unreadable),
      note: str(r.note, 300),
    };
    if (fields.directors && fields.directors.length === 0) delete fields.directors;
    for (const k of Object.keys(fields) as (keyof ExtractedFields)[]) if (fields[k] === undefined) delete fields[k];
    const issuedOn = cleanDate(r.issued_on, opts.today, "issued");
    let validUntil = cleanDate(r.valid_until, opts.today, "until");
    // «Действует до» раньше выдачи — модель взяла другую дату (Erstpräqualifikation
    // у PQ-KEP-Bescheinigung на пакете BRO): такой срок не берём.
    if (validUntil && issuedOn && validUntil < issuedOn) validUntil = null;
    docs.push({
      docType: code,
      pageFrom: from,
      pageTo: to,
      issuerName: str(r.issuer_name, 200) ?? "",
      issuedOn,
      validUntil,
      gemeinde: str(r.gemeinde, 120) ?? null,
      confidence: Math.round(conf * 100) / 100,
      fields,
    });
  }
  docs.sort((a, b) => a.pageFrom - b.pageFrom || a.pageTo - b.pageTo);

  // Пересечения: следующий начинается после предыдущего; пустой — выбрасываем.
  const out: RecognizedDoc[] = [];
  for (const d of docs) {
    const prev = out[out.length - 1];
    if (prev && d.pageFrom <= prev.pageTo) {
      const from = prev.pageTo + 1;
      if (from > d.pageTo) continue;
      out.push({ ...d, pageFrom: from });
    } else out.push(d);
  }

  // Непокрытые страницы — к соседу (продолжение документа, не отдельный документ).
  if (out.length === 0) {
    return [
      {
        docType: UNKNOWN_TYPE,
        pageFrom: 1,
        pageTo: pages,
        issuerName: "",
        issuedOn: null,
        validUntil: null,
        gemeinde: null,
        confidence: 0,
        fields: {},
      },
    ];
  }
  out[0] = { ...out[0], pageFrom: 1 };
  for (let i = 0; i < out.length; i++) {
    const next = out[i + 1];
    out[i] = { ...out[i], pageTo: next ? next.pageFrom - 1 : pages };
  }
  return out;
}

/** Кусок PDF для одного вызова: запрос к API ограничен 32 МБ, base64 раздувает на треть. */
export const CHUNK_MAX_BYTES = 12 * 1024 * 1024;
export const CHUNK_MAX_PAGES = 15;

/**
 * Разбить страницы на куски по размеру: скан пакета BRO — 24 МБ на 20 страниц,
 * одним запросом он не пролезает. Размер страницы меряем, вырезая её в
 * отдельный PDF. Чистая часть — `planChunks`.
 */
export function planChunks(pageSizes: readonly number[], maxBytes = CHUNK_MAX_BYTES, maxPages = CHUNK_MAX_PAGES) {
  const chunks: { from: number; to: number }[] = [];
  let from = 1;
  let size = 0;
  for (let i = 0; i < pageSizes.length; i++) {
    const page = i + 1;
    const n = page - from;
    if (n > 0 && (size + pageSizes[i] > maxBytes || n >= maxPages)) {
      chunks.push({ from, to: page - 1 });
      from = page;
      size = 0;
    }
    size += pageSizes[i];
  }
  if (pageSizes.length) chunks.push({ from, to: pageSizes.length });
  return chunks;
}

/** Пакет «в обработке» дольше этого — зависший, можно повторить (B5). */
export const BATCH_STALE_MS = 10 * 60 * 1000;

export function batchIsStale(batch: { status: string; updated_at: string }, nowMs: number = Date.now()): boolean {
  return batch.status === "processing" && nowMs - Date.parse(batch.updated_at) > BATCH_STALE_MS;
}

/** Нужна ли модель посильнее: неизвестный тип или низкая уверенность хоть у одного. */
export function needsStrongerModel(docs: readonly RecognizedDoc[], minConfidence = MIN_CONFIDENCE): boolean {
  return docs.some((d) => d.docType === UNKNOWN_TYPE || d.confidence < minConfidence);
}

export type RecognitionBucket = "ok" | "check" | "unknown";

/**
 * Для итога пакета: «ок» — тип известен, уверенность не ниже порога и есть
 * дата, от которой считается срок; «проверить» — остальное с известным типом;
 * «не распознан» — UNKNOWN/OTHER. Подтверждать всё равно каждый документ (Р6).
 */
export function recognitionBucket(
  doc: Pick<RecognizedDoc, "docType" | "confidence" | "issuedOn" | "validUntil">,
  type: Pick<MaDocType, "validity_source"> | undefined,
  instanceResolved: boolean,
  minConfidence = MIN_CONFIDENCE,
): RecognitionBucket {
  if (!type || doc.docType === UNKNOWN_TYPE || doc.docType === "OTHER") return "unknown";
  if (doc.confidence < minConfidence || !instanceResolved) return "check";
  if (ALWAYS_CHECK_TYPES.has(doc.docType)) return "check";
  if (type.validity_source === "explicit_until" && !doc.validUntil) return "check";
  if (type.validity_source === "issue_date" && !doc.issuedOn) return "check";
  return "ok";
}

// ── Адресат ──────────────────────────────────────────────────────────────────

/**
 * Имя и адрес адресата порознь. ИИ иногда кладёт в имя всю строку шапки —
 * «BRO LOGISTIK GmbH, Am Mostpfuhl 9, 12529 Schönefeld» (прогон BRO, 29.09), и
 * сравнение с именем по реестру давало ложное «имя отличается». Строка с
 * индексом и запятой режется по первой запятой; адрес берётся из хвоста, только
 * если своего поля адреса нет.
 */
export function splitAddressee(name: string | undefined, address: string | undefined): { name?: string; address?: string } {
  if (!name || !/\b\d{5}\b/.test(name)) return { name, address };
  const i = name.indexOf(",");
  if (i <= 0) return { name, address };
  const head = name.slice(0, i).trim();
  const tail = name.slice(i + 1).trim();
  if (!head || /\b\d{5}\b/.test(head)) return { name, address };
  return { name: head, address: address || tail || undefined };
}

// ── Община ───────────────────────────────────────────────────────────────────

const GEMEINDE_NOISE =
  /\b(stadtverwaltung|gemeindeverwaltung|steueramt|stadtkasse|gemeindekasse|kasse|hansestadt|landeshauptstadt|stadt|gemeinde|markt|amt|der|des|die)\b/g;

function gemeindeCore(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(GEMEINDE_NOISE, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Община со справки → община фирмы из «Локаций». ИИ пишет как напечатано
 * («Stadt Schönefeld», «Steueramt der Gemeinde Schönefeld»), трекер ждёт
 * «Schönefeld»: без сопоставления справка вставала отдельной строкой, а нужная
 * оставалась «не загружено» (QA 29.09, J3). Не узнали — ключ как есть, но
 * «проверить».
 */
export function matchGemeinde(text: string | null | undefined, known: readonly string[]): { key: string | null; exact: boolean } {
  const raw = (text ?? "").trim();
  if (!raw) return { key: null, exact: false };
  const core = gemeindeCore(raw);
  const hit = known.find((g) => gemeindeCore(g) === core);
  return hit ? { key: hit, exact: true } : { key: raw, exact: false };
}

// ── Кассы ────────────────────────────────────────────────────────────────────

/** Для сравнения названий: без регистра, умляутов-вариантов, пунктуации и хвоста «Die Gesundheitskasse». */
export function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/die gesundheitskasse|gesundheitskasse/g, " ")
    .replace(/[^a-z0-9+]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Касса по названию со справки: точное название или псевдоним, иначе самый
 * длинный псевдоним, целиком входящий в название («AOK Nordost – Die
 * Gesundheitskasse, Berlin» → AOK_NORDOST). Голое «AOK» не угадываем (регион
 * решает, какая это касса), частная страховка — не касса справки.
 */
export function matchInsurerName(text: string | undefined, insurers: readonly HealthInsurer[]): string | null {
  if (!text) return null;
  const t = normalizeName(text);
  if (!t || t === "aok") return null;
  let best: { code: string; len: number } | null = null;
  for (const h of insurers) {
    if (h.code === "PKV") continue;
    for (const cand of [h.name, ...h.aliases]) {
      const c = normalizeName(cand);
      if (!c || c === "aok") continue;
      if (t === c) return h.code;
      const inside = ` ${t} `.includes(` ${c} `);
      if (inside && c.length >= 3 && (!best || c.length > best.len)) best = { code: h.code, len: c.length };
    }
  }
  return best?.code ?? null;
}

/** Касса совпала точно (название или псевдоним), а не по вхождению — только тогда «ок». */
export function insurerMatchIsExact(text: string | undefined, code: string, insurers: readonly HealthInsurer[]): boolean {
  if (!text) return false;
  const t = normalizeName(text);
  const h = insurers.find((x) => x.code === code);
  return Boolean(h && [h.name, ...h.aliases].some((c) => normalizeName(c) === t));
}

/**
 * Типы, которые ИИ путает с закрытыми (эмитент Bundesamt für Justiz — GZR и
 * Führungszeugnis; касса — справка и Mitgliedsbescheinigung GF): всегда
 * «проверить», даже при высокой уверенности (прогулка этапа 3, п. 1).
 */
export const ALWAYS_CHECK_TYPES: ReadonlySet<string> = new Set([
  "GZR",
  "FZ_FRACHTFUEHRER",
  "UB_KK",
  "MITGLIED_KK_GF",
  "STEUER_FA_VERTRETER",
  "STRAF_ERKL",
]);

/** Действующая касса: слитая после последнего дня — преемник. */
export function successorInsurer(code: string, insurers: ReadonlyMap<string, HealthInsurer>, onDate: string): string {
  let c = code;
  for (let i = 0; i < 5; i++) {
    const row = insurers.get(c);
    if (!row?.merged_into || !row.active_to || row.active_to >= onDate) return c;
    c = row.merged_into;
  }
  return c;
}

/** GF по имени со справки: совпадение нормализованного имени (в любом порядке слов). */
export function matchDirectorName(
  text: string | undefined,
  directors: readonly { id: string; full_name: string }[],
): string | null {
  if (!text) return null;
  const words = (s: string) => normalizeName(s).split(" ").filter((w) => w.length > 1).sort().join(" ");
  const t = words(text);
  if (!t) return null;
  const hit = directors.filter((d) => words(d.full_name) === t);
  return hit.length === 1 ? hit[0].id : null;
}

// ── Промпт ───────────────────────────────────────────────────────────────────

/** Системный промпт со справочником типов — одинаковый для всех вызовов (кэшируется). */
export function recognitionSystemPrompt(types: readonly Pick<MaDocType, "code" | "name_de" | "issuer_hint" | "sensitivity">[]): string {
  const catalog = types
    .map((t) => `- ${t.code}: ${t.name_de}${t.issuer_hint ? ` (issuer: ${t.issuer_hint})` : ""}${t.sensitivity === "high" ? " [RESTRICTED]" : ""}`)
    .join("\n");
  return `You split and classify a package of German company documents that a KEP (parcel) subcontractor collects for market access: registration with the Bundesnetzagentur (PostG), PQ-KEP prequalification and the customer's (Auftraggeber's) document list.

Document type catalog (use the code exactly):
${catalog}
- ${UNKNOWN_TYPE}: none of the above / cannot tell

Rules:
- The input may contain several documents one after another. Report every document with its page range (1-based, inclusive). A page that only continues the previous document (e.g. "Seite 2 von 2", a page with only a Datenschutzhinweis / legal notice, an Anlage) belongs to that document — do NOT report it as a separate document.
- BNETZA_36_OLD = the old "Registrierungsbestätigung / Anzeige nach § 36 Postgesetz". BNETZA_AV = the new Anbieterverzeichnis entry or application confirmation (§ 4 PostG). Do not confuse them.
- UBB_BG_QUAL = qualified Unbedenklichkeitsbescheinigung of the Berufsgenossenschaft WITH Lohnsummen / Gefahrtarifstellen (usually "qualifizierte"); UBB_BG_SIMPLE = without them.
- STEUER_FA = Bescheinigung in Steuersachen from a Finanzamt for the company; STEUER_GEMEINDE = from a Gemeinde / Stadtkasse / Steueramt of a municipality (report gemeinde); STEUER_FA_VERTRETER = issued for a person (legal representative) of a GmbH/UG/AG. A certificate for the OWNER of a sole proprietorship (Einzelunternehmen, "Inh.", e.K.) is the company's own certificate → STEUER_FA.
- UB_KK = Unbedenklichkeitsbescheinigung of a Krankenkasse or the Minijob-Zentrale: report insurer_name exactly as printed (with region, e.g. "AOK Nordost"), employee_count (number of insured employees if printed), betriebsnummer, contributions_paid (true if contributions are confirmed as paid on time).
- Dates as YYYY-MM-DD. issued_on = date of issue (Ausstellungsdatum / Datum). valid_until = only an explicitly printed validity end ("gültig bis", "Gültigkeit bis"); a date of first prequalification (Erstpräqualifikation), registration or founding is NOT valid_until. Never compute dates.
- addressee_name / addressee_address = the company the document is ABOUT (whose taxes, contributions, registration it certifies), exactly as printed — NOT a tax adviser, "z. Hd." or c/o postal recipient. legal_form_text = its legal form as printed (GmbH, UG, KG, e.K., …).
- register_number = HRB/HRA number; reference_number = PQ-KEP Reg-Nr, IHK Ident-Nr, BNetzA Stammnummer / Registrierungsnummer, licence number.
- Steuerbescheinigung: tax_types = which of USt, LSt, GewSt, ESt, KSt are covered; has_arrears = true if tax arrears (Rückstände) are stated, false if it says there are none; payments_late = true if payments or returns are stated as predominantly late ("überwiegend verspätet"), false if punctual; tax_penalties = true if tax penalty / criminal tax proceedings in the last 36 months are stated, false if denied; original_only = true if it says it is only valid in the original. Omit a boolean when the document does not say it.
- HRA (Handelsregisterauszug): directors = names of all Geschäftsführer / persons with power of representation.
- Gewerbezentralregister / Schuldnerverzeichnis: has_entries = true if there are entries, false for "keine Eintragung".
- UBB_BG_QUAL: lohnsumme_eur if printed.
- [RESTRICTED] types (criminal-proceedings declaration, Führungszeugnis, documents about a person): report ONLY type, pages, issued_on, person_name and signed — never their content.
- NEVER extract IBAN, bank account or payment details.
- confidence = 0..1 how sure you are about type and page range. unreadable = true if the scan is blurred, cut off or too dark to read reliably (still report the best-guess type).
- Always call report_documents. No prose.`;
}

/** Tool-схема ответа. Коды типов — из справочника (enum), иначе модель придумает свои. */
export function recognitionTool(typeCodes: readonly string[]) {
  return {
    name: "report_documents",
    description: "Report every document found in the uploaded package with its page range and extracted fields.",
    input_schema: {
      type: "object" as const,
      properties: {
        documents: {
          type: "array",
          items: {
            type: "object",
            properties: {
              doc_type: { type: "string", enum: [...typeCodes, UNKNOWN_TYPE] },
              page_from: { type: "integer" },
              page_to: { type: "integer" },
              issuer_name: { type: "string" },
              issued_on: { type: "string", description: "YYYY-MM-DD" },
              valid_until: { type: "string", description: "YYYY-MM-DD, only if explicitly printed" },
              addressee_name: { type: "string" },
              addressee_address: { type: "string" },
              insurer_name: { type: "string" },
              gemeinde: { type: "string" },
              person_name: { type: "string" },
              employee_count: { type: "integer" },
              betriebsnummer: { type: "string" },
              register_number: { type: "string" },
              reference_number: { type: "string" },
              lohnsumme_eur: { type: "number" },
              tax_types: { type: "array", items: { type: "string", enum: ["USt", "LSt", "GewSt", "ESt", "KSt"] } },
              has_arrears: { type: "boolean" },
              has_entries: { type: "boolean" },
              contributions_paid: { type: "boolean" },
              payments_late: { type: "boolean" },
              tax_penalties: { type: "boolean" },
              legal_form_text: { type: "string" },
              directors: { type: "array", items: { type: "string" } },
              unreadable: { type: "boolean" },
              original_only: { type: "boolean" },
              signed: { type: "boolean" },
              confidence: { type: "number" },
              note: { type: "string" },
            },
            required: ["doc_type", "page_from", "page_to", "confidence"],
          },
        },
      },
      required: ["documents"],
    },
  };
}

/**
 * Стык двух кусков большого пакета (≥ 12 МБ режется на части для модели).
 * Документ на границе (стр. 10–11) модель видит двумя половинами: вторая
 * приходит либо тем же типом, либо «не распознан» на одну страницу. Такие
 * половины склеиваются обратно (QA этапа 3); два соседних документа одного
 * типа от разных выдавших остаются раздельными.
 */
export function joinChunkSeam(prev: RecognizedDoc[], next: RecognizedDoc[]): RecognizedDoc[] {
  const last = prev[prev.length - 1];
  const first = next[0];
  if (!last || !first || first.pageFrom !== last.pageTo + 1) return [...prev, ...next];
  const sameIssuer =
    normalizeName(first.issuerName || "") === normalizeName(last.issuerName || "") ||
    !first.issuerName ||
    !last.issuerName;
  const continuation =
    (first.docType === UNKNOWN_TYPE && first.pageTo === first.pageFrom && last.docType !== UNKNOWN_TYPE) ||
    (first.docType === last.docType && first.docType !== UNKNOWN_TYPE && sameIssuer);
  if (!continuation) return [...prev, ...next];
  const merged: RecognizedDoc = {
    ...last,
    pageTo: first.pageTo,
    issuedOn: last.issuedOn ?? first.issuedOn,
    validUntil: last.validUntil ?? first.validUntil,
    confidence: Math.min(last.confidence, first.docType === UNKNOWN_TYPE ? last.confidence : first.confidence),
    fields: { ...first.fields, ...last.fields },
  };
  return [...prev.slice(0, -1), merged, ...next.slice(1)];
}
