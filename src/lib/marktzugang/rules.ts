// src/lib/marktzugang/rules.ts — правила проверки Marktzugang (ТЗ § 6, этап 4,
// спек § 11 и решения прогулки § 11.8). Чистая логика: находки не хранятся,
// считаются при каждом показе (Р4); из базы — только настройка правил
// (`ma_rules`: включено, серьёзность, пороги, списки, блок, кто отклоняет) и
// отклонения человека.
//
// Сроки (B), полнота (E1), строки касс/Minijob/общин (E3/E8/E12), регистрация
// BNetzA (F2/F3/F7) — движок трекеров (`trackers.ts`); здесь остальное.
//
// Главное правило: нет поля — правило не оценивается. Документы, распознанные
// до этапа 4, и ручные без извлечения ложных находок не получают (п. 7).
import type { MaDirector } from "@/types/database";
import { addDaysIso, daysBetween } from "./dates";
import { paysViaInsurer, PGR_NOT_VIA_INSURER, type HeadcountRow } from "./facts";
import { splitAddressee, type ExtractedFields } from "./recognition";
import { compareVersions, type BlockedDocs, type EngineDoc, type EngineFacts, type Tracker } from "./trackers";

// ── Вход ─────────────────────────────────────────────────────────────────────

export type RuleSeverity = "info" | "warning" | "critical";

export type RuleConfig = {
  code: string;
  enabled: boolean;
  severity: RuleSeverity;
  /** Пусто — все списки, где документ засчитан. */
  lists: readonly string[];
  params: Record<string, unknown>;
  blocking: boolean;
  dismiss_by: "editor" | "admin" | "none";
};

export type RuleDoc = EngineDoc & {
  extracted: ExtractedFields | null;
  /** Закрытый документ, строка которого вызывающему не видна — содержания нет. */
  hidden?: boolean;
};

export type RuleProfile = {
  legal_name: string;
  street: string;
  postal_code: string;
  city: string;
  branches: { street: string; postal_code: string; city: string }[];
  hr_number: string;
  legal_form_code: string | null;
  betriebsnummer: string;
  extra_betriebsnummern: string[];
  bnetza_status: string;
  bnetza_route: "license" | "documents" | null;
  elster_ready: boolean;
  bnetza_customer_reported_on: string | null;
  bnetza_applied_on: string | null;
  pq_reg_nr: string;
};

export type KeyDataEvent = {
  id: string;
  field: "legal_name" | "address" | "hr_number" | "legal_form_code" | "betriebsnummer";
  old_value: string;
  new_value: string;
  changed_at: string;
};

export type RuleSubcontractor = { id: string; name: string; pq_reg_nr: string; archived_at: string | null };

export type RulesInput = {
  rules: ReadonlyMap<string, RuleConfig>;
  docs: RuleDoc[];
  /** Трекеры, посчитанные уже с блоками — «текущий документ» строки. */
  trackers: Tracker[];
  facts: EngineFacts;
  profile: RuleProfile | null;
  keyEvents: KeyDataEvent[];
  directors: MaDirector[];
  subcontractors: RuleSubcontractor[];
  /** Пробелы данных `ma_data_gaps` (E2/E4/E9 молчат при пробелах). */
  gaps: { gap: string; n: number }[];
  /** Численность на дату справок касс — только на страницах Marktzugang (E2/E9). */
  headcountAt: { date: string; rows: HeadcountRow[] } | null;
  today: string;
};

// ── Выход ────────────────────────────────────────────────────────────────────

export type Finding = {
  rule: string;
  severity: RuleSeverity;
  lists: string[];
  documentId: string | null;
  instanceKey: string | null;
  /** Параметры текста (`maRule_<код>`). */
  params: Record<string, string | number>;
  blocking: boolean;
  dismissBy: RuleConfig["dismiss_by"];
  /**
   * `live` — на действующем текущем документе или про фирму: идёт в трекер,
   * ⚠ и колокольчик. `doc` — только в карточке документа (прежняя версия,
   * неподтверждённый, просроченный).
   */
  scope: "live" | "doc";
  /** Баннер (F1): не в колокольчик и не отклоняется. */
  banner: boolean;
  /** Хеш опознающих параметров: изменились — отклонение не действует. */
  hash: string;
};

export type Dismissal = {
  id: string;
  rule_code: string;
  document_id: string | null;
  instance_key: string | null;
  params_hash: string;
  reason: string;
  dismissed_at: string;
  revoked_at: string | null;
};

// ── Нормализация и сравнение ─────────────────────────────────────────────────

const LEGAL_FORM_WORDS =
  /\b(gmbh\s*&\s*co\.?\s*kg|gmbh|ug\s*\(haftungsbeschr[aä]nkt\)|ug|ag|kg|ohg|gbr|e\.?\s*k\.?|mbh|haftungsbeschr[aä]nkt)\b/g;

/** Имя фирмы для сравнения: без регистра, умлаутов, правовой формы и знаков. */
export function normalizeCompanyName(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(LEGAL_FORM_WORDS, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function bigrams(s: string): string[] {
  const t = ` ${s} `;
  const out: string[] = [];
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
  return out;
}

/** Сходство Дайса по биграммам, 0..1. */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeCompanyName(a);
  const y = normalizeCompanyName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const bx = bigrams(x);
  const by = new Map<string, number>();
  for (const g of bigrams(y)) by.set(g, (by.get(g) ?? 0) + 1);
  let hit = 0;
  for (const g of bx) {
    const n = by.get(g) ?? 0;
    if (n > 0) {
      hit++;
      by.set(g, n - 1);
    }
  }
  return (2 * hit) / (bx.length + bigrams(y).length);
}

/** Почтовый индекс (5 цифр) из адреса. */
export function postalCodeOf(address: string): string | null {
  return /\b(\d{5})\b/.exec(address)?.[1] ?? null;
}

const digits = (s: string) => s.replace(/\D/g, "");

/** Правовая форма из напечатанного текста → код профиля; не узнали — null. */
export function legalFormFromText(text: string): string | null {
  const t = text
    .toLowerCase()
    .replace(/\s+/g, " ")
    // Полные названия — ИИ пишет форму так, как напечатано.
    .replace(/unternehmergesellschaft/g, "ug")
    .replace(/gesellschaft mit beschr(ä|ae)nkter haftung/g, "gmbh")
    .replace(/aktiengesellschaft/g, "ag")
    .replace(/offene handelsgesellschaft/g, "ohg")
    .replace(/kommanditgesellschaft/g, "kg")
    .replace(/gesellschaft b(ü|ue)rgerlichen rechts/g, "gbr");
  if (/gmbh ?& ?co\.? ?kg/.test(t)) return "gmbh_co_kg";
  if (/\bug\b/.test(t)) return "ug";
  if (/\bgmbh\b/.test(t)) return "gmbh";
  if (/\bag\b/.test(t)) return "ag";
  if (/\bohg\b/.test(t)) return "ohg";
  if (/\bkg\b/.test(t)) return "kg";
  if (/\bgbr\b/.test(t)) return "gbr";
  if (/\be\. ?k\.?(?![a-z])|eingetragene[rn]? kauf/.test(t)) return "ek";
  return null;
}

/** Канонический JSON (ключи по алфавиту) → FNV-1a 32 бита, hex. */
export function findingHash(value: Record<string, unknown>): string {
  const canon = JSON.stringify(
    Object.keys(value)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        acc[k] = value[k];
        return acc;
      }, {}),
  );
  let h = 0x811c9dc5;
  for (let i = 0; i < canon.length; i++) {
    h ^= canon.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** Дата момента по Берлину: срез UTC-метки ночью дал бы «вчера» (QA этапа 4). */
export function berlinDate(ts: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(ts),
  );
}

function easterSunday(year: number): string {
  // Григорианская Пасха (алгоритм Мееуса/Джонса/Бутчера).
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Общенемецкие праздники (без земельных): Werktage их не считают (§ 193 BGB). */
export function isGermanHoliday(iso: string): boolean {
  const md = iso.slice(5);
  if (["01-01", "05-01", "10-03", "12-25", "12-26"].includes(md)) return true;
  const easter = easterSunday(Number(iso.slice(0, 4)));
  return [-2, 1, 39, 50].some((off) => addDaysIso(easter, off) === iso);
}

/**
 * Werktage (пн–сб, без общенемецких праздников) после даты: срок «в течение N
 * Werktage». Конец срока, выпавший на субботу, воскресенье или праздник,
 * переносится на следующий рабочий день (§ 193 BGB) — иначе «срок истёк»
 * показывался бы на день-два раньше (QA 29.09, T3).
 */
export function addWerktage(iso: string, n: number): string {
  const dow = (x: string) => new Date(`${x}T00:00:00Z`).getUTCDay();
  let d = iso;
  let left = n;
  while (left > 0) {
    d = addDaysIso(d, 1);
    if (dow(d) !== 0 && !isGermanHoliday(d)) left--;
  }
  while (dow(d) === 6 || dow(d) === 0 || isGermanHoliday(d)) d = addDaysIso(d, 1);
  return d;
}

/** `lastAt` — момент последней правки в склейке: «новое» шлём, только когда склейка закрыта (сутки). */
export type KeyChange = { key: string; field: KeyDataEvent["field"]; from: string; to: string; date: string; lastAt: string };

const sameValue = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Журнал ключевых данных → изменения. Правки одного поля в пределах суток —
 * одно изменение «было → стало»: опечатка и её исправление изменением не
 * являются, а промежуточное значение не становится «прежним именем» фирмы
 * (QA этапа 4, обратный путь п. 1).
 */
export function consolidateKeyEvents(events: readonly KeyDataEvent[]): KeyChange[] {
  const byField = new Map<string, KeyDataEvent[]>();
  for (const e of events) byField.set(e.field, [...(byField.get(e.field) ?? []), e]);
  const out: KeyChange[] = [];
  for (const list of byField.values()) {
    const sorted = [...list].sort((a, b) => a.changed_at.localeCompare(b.changed_at));
    const fieldOut: KeyChange[] = [];
    let start = 0;
    for (let i = 0; i < sorted.length; i++) {
      const next = sorted[i + 1];
      const gap = next ? Date.parse(next.changed_at) - Date.parse(sorted[i].changed_at) : Infinity;
      if (gap < 24 * 3600 * 1000) continue;
      const first = sorted[start];
      const last = sorted[i];
      if (!sameValue(first.old_value, last.new_value) && !isCompletion(first.old_value, last.new_value)) {
        const change: KeyChange = {
          key: `ev:${last.id}`,
          field: last.field,
          from: first.old_value,
          to: last.new_value,
          date: berlinDate(first.changed_at),
          lastAt: last.changed_at,
        };
        // Исправление позже суток: A→B, потом B→A — обе правки гасятся (опечатку
        // заметили на следующий день; QA 29.09, U1).
        const prev = fieldOut[fieldOut.length - 1];
        if (
          prev &&
          sameValue(prev.from, change.to) &&
          sameValue(prev.to, change.from) &&
          Date.parse(first.changed_at) - Date.parse(prev.lastAt) <= REVERT_WINDOW_MS
        ) {
          fieldOut.pop();
        } else {
          fieldOut.push(change);
        }
      }
      start = i + 1;
    }
    out.push(...fieldOut);
  }
  return out;
}

/** Возврат к прежнему значению в пределах двух недель — исправление, не изменение фирмы. */
const REVERT_WINDOW_MS = 14 * 24 * 3600 * 1000;

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * Дозаполнение: все слова прежнего значения остались, добавились новые
 * («Hauptstr 1» → «Hauptstr 1 12529 Schönefeld»). Фирма та же, данные просто
 * дописали — при подключении фирмы, уже состоящей в PQ, это давало ложное
 * «сообщи об изменении» с письмом (QA 29.09, U1).
 */
export function isCompletion(from: string, to: string): boolean {
  const a = words(from);
  const b = words(to);
  if (a.length === 0 || b.length <= a.length) return false;
  const pool = [...b];
  for (const w of a) {
    const i = pool.indexOf(w);
    if (i < 0) return false;
    pool.splice(i, 1);
  }
  return true;
}

// ── Типы документов ──────────────────────────────────────────────────────────

/** Выдаются на фирму: адресата и адрес сверяем с профилем (п. 12). */
const COMPANY_DOC_TYPES = new Set([
  "STEUER_FA",
  "STEUER_GEMEINDE",
  "UB_KK",
  "UBB_BG_QUAL",
  "UBB_BG_SIMPLE",
  "IHK",
  "HRA",
  "GZR",
  "SCHULDNER",
  "PQ_CERT",
  "BNETZA_AV",
  "BNETZA_36_OLD",
  "GEWERBE",
  "GUEKG",
  "EU_LIZENZ",
]);
const REGISTER_DOC_TYPES = new Set(["HRA", "IHK", "GZR"]);
const TAX_DOC_TYPES = new Set(["STEUER_FA", "STEUER_GEMEINDE"]);
const ELSTER_LEGAL_FORMS = new Set(["gmbh", "ug", "ag", "gmbh_co_kg"]);

/**
 * Поля распознавания, на которых стоят правила, — человек проверяет и правит
 * их в карточке документа (спек § 11.8, п. 6).
 */
const FACT_FIELDS: Record<string, readonly string[]> = {
  STEUER_FA: ["addressee_name", "has_arrears", "payments_late", "tax_penalties", "original_only"],
  STEUER_GEMEINDE: ["addressee_name", "has_arrears"],
  UB_KK: ["addressee_name", "betriebsnummer", "employee_count", "contributions_paid"],
  GZR: ["addressee_name", "has_entries", "register_number"],
  SCHULDNER: ["addressee_name", "has_entries"],
  HRA: ["addressee_name", "register_number"],
  IHK: ["addressee_name", "register_number"],
};

export function factFieldsFor(docType: string): readonly string[] {
  return FACT_FIELDS[docType] ?? [];
}

// ── Движок ───────────────────────────────────────────────────────────────────

type Draft = {
  rule: string;
  documentId?: string | null;
  instanceKey?: string | null;
  params?: Record<string, string | number>;
  /** Опознающие параметры для хеша (по умолчанию — все `params`). */
  ident?: Record<string, unknown>;
  lists?: string[];
  scope?: "live" | "doc";
  severity?: RuleSeverity;
  banner?: boolean;
};

/** Где документ — текущий засчитанный (действует или «проблема»), по спискам. */
function liveLists(trackers: Tracker[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const tr of trackers) {
    for (const item of tr.items) {
      for (const row of item.rows) {
        if (!row.doc) continue;
        if (row.state !== "ok" && row.state !== "expiring" && row.state !== "problem") continue;
        const set = out.get(row.doc.id) ?? new Set<string>();
        set.add(tr.list.code);
        out.set(row.doc.id, set);
      }
    }
  }
  return out;
}

function listApplies(trackers: Tracker[], code: string): boolean {
  return trackers.some((t) => t.list.code === code);
}

/** Строка трекера закрыта действующим документом этого типа (в любом списке). */
function hasLive(trackers: Tracker[], docTypes: readonly string[]): boolean {
  return trackers.some((tr) =>
    tr.items.some((it) =>
      it.rows.some(
        (r) => r.doc && docTypes.includes(r.doc.doc_type) && (r.state === "ok" || r.state === "expiring" || r.state === "problem"),
      ),
    ),
  );
}

/**
 * Блокирующие находки — до трекеров: строка с долгами красная, а не зелёная.
 * Только подтверждённые документы и только правила с `blocking`.
 */
export function blockedDocs(
  docs: readonly RuleDoc[],
  rules: ReadonlyMap<string, RuleConfig>,
  dismissals: readonly Dismissal[] = [],
): BlockedDocs {
  const out = new Map<string, { rule: string; lists: readonly string[] }>();
  // Хеш тот же, что у находки в `finalize`: у D1/D7 параметров нет.
  const hash = findingHash({ blocking: true });
  for (const d of docs) {
    if (d.status !== "ok" || !d.extracted || d.hidden) continue;
    for (const code of contentRulesFor(d)) {
      const r = rules.get(code);
      const dismissed = dismissals.some(
        (x) => !x.revoked_at && x.rule_code === code && x.document_id === d.id && !x.instance_key && x.params_hash === hash,
      );
      if (r?.enabled && r.blocking && !dismissed) {
        out.set(d.id, { rule: code, lists: r.lists });
        break;
      }
    }
  }
  return out;
}

/** Правила содержания, сработавшие на документе (без учёта настройки). */
function contentRulesFor(d: RuleDoc): string[] {
  const x = d.extracted ?? {};
  const out: string[] = [];
  if (TAX_DOC_TYPES.has(d.doc_type) && x.has_arrears === true) out.push("R-D1");
  if (d.doc_type === "SCHULDNER" && x.has_entries === true) out.push("R-D7");
  return out;
}

export function evaluateRules(input: RulesInput): Finding[] {
  const { rules, docs, trackers, facts, profile, today } = input;
  const live = liveLists(trackers);
  const drafts: Draft[] = [];
  const gap = (name: string) => input.gaps.find((g) => g.gap === name)?.n ?? 0;
  const param = (code: string, key: string, fallback: number) => {
    const v = rules.get(code)?.params?.[key];
    return typeof v === "number" && Number.isFinite(v) ? v : fallback;
  };

  // Имена, адреса и номера фирмы — текущие и прежние (журнал): документ,
  // выписанный на старое имя до переименования, не «чужой» (п. 4).
  const names = new Set<string>();
  const postcodes = new Set<string>();
  const betriebsnummern = new Set<string>();
  const hrNumbers = new Set<string>();
  if (profile) {
    if (profile.legal_name.trim()) names.add(profile.legal_name.trim());
    if (/^\d{5}$/.test(profile.postal_code.trim())) postcodes.add(profile.postal_code.trim());
    for (const b of profile.branches ?? []) if (/^\d{5}$/.test((b.postal_code ?? "").trim())) postcodes.add(b.postal_code.trim());
    for (const n of [profile.betriebsnummer, ...(profile.extra_betriebsnummern ?? [])]) if (digits(n)) betriebsnummern.add(digits(n));
    if (digits(profile.hr_number)) hrNumbers.add(digits(profile.hr_number));
  }
  const nameKnown = names.size > 0;
  const keyChanges = consolidateKeyEvents(input.keyEvents);
  for (const c of keyChanges) {
    if (c.field === "legal_name" && c.from.trim()) names.add(c.from.trim());
    if (c.field === "address") {
      const pc = postalCodeOf(c.from);
      if (pc) postcodes.add(pc);
    }
    if (c.field === "betriebsnummer" && digits(c.from)) betriebsnummern.add(digits(c.from));
    if (c.field === "hr_number" && digits(c.from)) hrNumbers.add(digits(c.from));
  }

  // ── Правила содержания: A5/C1–C5, D, G1, A4 — по документу ──
  for (const d of docs) {
    if (d.hidden) continue;
    const x = d.extracted ?? {};
    const docLists = live.get(d.id);
    const scope: "live" | "doc" = d.status === "ok" && docLists ? "live" : "doc";
    const lists = docLists ? [...docLists] : [];
    const base = { documentId: d.id, scope, lists };

    if (d.status === "needs_confirmation") {
      if (d.doc_type === "OTHER") drafts.push({ ...base, rule: "R-A4" });
      // Нечитаемо — только до подтверждения: подтвердивший прочитал сам (п. 11).
      if (x.unreadable === true) drafts.push({ ...base, rule: "R-G1" });
    }

    if (COMPANY_DOC_TYPES.has(d.doc_type)) {
      const addressee = splitAddressee(x.addressee_name?.trim(), x.addressee_address);
      const printed = addressee.name ?? "";
      const pc = addressee.address ? postalCodeOf(addressee.address) : null;
      const pcForeign = pc !== null && postcodes.size > 0 && !postcodes.has(pc);
      let nameFlagged = false;
      if (printed && nameKnown) {
        const sim = Math.max(...[...names].map((n) => nameSimilarity(printed, n)));
        if (sim < 0.4 && pcForeign) {
          drafts.push({ ...base, rule: "R-A5", params: { name: printed }, ident: { name: normalizeCompanyName(printed), pc } });
          nameFlagged = true;
        } else if (sim < 0.999) {
          drafts.push({ ...base, rule: "R-C1", params: { name: printed }, ident: { name: normalizeCompanyName(printed) } });
        }
      }
      if (!nameFlagged && pcForeign && addressee.address) {
        drafts.push({ ...base, rule: "R-C2", params: { address: addressee.address }, ident: { pc } });
      }
      if (x.legal_form_text && profile?.legal_form_code) {
        const code = legalFormFromText(x.legal_form_text);
        if (code && code !== profile.legal_form_code) {
          drafts.push({ ...base, rule: "R-C5", params: { form: x.legal_form_text }, ident: { code } });
        }
      }
    }
    if (d.doc_type === "UB_KK" && x.betriebsnummer && betriebsnummern.size > 0 && !betriebsnummern.has(digits(x.betriebsnummer))) {
      drafts.push({ ...base, rule: "R-C3", params: { number: x.betriebsnummer }, ident: { number: digits(x.betriebsnummer) } });
    }
    if (REGISTER_DOC_TYPES.has(d.doc_type) && x.register_number && hrNumbers.size > 0) {
      const n = digits(x.register_number);
      if (n && !hrNumbers.has(n)) drafts.push({ ...base, rule: "R-C4", params: { number: x.register_number }, ident: { number: n } });
    }

    if (TAX_DOC_TYPES.has(d.doc_type)) {
      if (x.has_arrears === true) drafts.push({ ...base, rule: "R-D1" });
      if (x.payments_late === true) drafts.push({ ...base, rule: "R-D2" });
      if (x.tax_penalties === true) drafts.push({ ...base, rule: "R-D3" });
      if (x.original_only === true) drafts.push({ ...base, rule: "R-D8" });
    }
    if (d.doc_type === "STEUER_FA" && Array.isArray(x.tax_types) && facts.legalPerson !== null) {
      // Персональные общества и ИП платят ESt, а не KSt (сверка права).
      const need = ["USt", "GewSt", "LSt", facts.legalPerson ? "KSt" : "ESt"];
      const missing = need.filter((t) => !x.tax_types!.includes(t));
      if (missing.length) drafts.push({ ...base, rule: "R-D4", params: { missing: missing.join(", ") }, ident: { missing } });
    }
    if (d.doc_type === "UB_KK" && x.contributions_paid === false) drafts.push({ ...base, rule: "R-D5" });
    if (d.doc_type === "GZR" && x.has_entries === true) drafts.push({ ...base, rule: "R-D6" });
    if (d.doc_type === "SCHULDNER" && x.has_entries === true) drafts.push({ ...base, rule: "R-D7" });
  }

  // ── A1: старая регистрация § 36 без новой ──
  const transitionEnd = String(rules.get("R-A1")?.params?.transition_end ?? "2026-08-19");
  if (today > transitionEnd && !hasLive(trackers, ["BNETZA_AV"])) {
    const old = newestOk(docs, "BNETZA_36_OLD");
    if (old) drafts.push({ rule: "R-A1", documentId: old.id, scope: "live", params: { date: transitionEnd } });
  }

  // ── A2: простая UBB BG вместо квалифицированной (PQ-KEP, Auftraggeber) ──
  const simpleNewest = newestOk(docs, "UBB_BG_SIMPLE");
  // Только свежая простая: истёкшая давно заменена или не нужна (QA этапа 4, п. 7).
  const simple =
    simpleNewest &&
    (simpleNewest.valid_until ? simpleNewest.valid_until >= today : Boolean(simpleNewest.issued_on) && daysBetween(simpleNewest.issued_on!, today) <= 365)
      ? simpleNewest
      : null;
  if (simple && (listApplies(trackers, "PQKEP") || listApplies(trackers, "AUFTRAGGEBER"))) {
    const hasQual = hasLive(trackers, ["UBB_BG_QUAL"]);
    drafts.push({
      rule: "R-A2",
      documentId: simple.id,
      scope: "live",
      severity: hasQual ? "info" : undefined,
      params: { variant: hasQual ? "has_qual" : "no_qual" },
    });
  }

  // ── E2, E4, E9: справки касс против «Сотрудников» ──
  const insurerGaps = gap("employees_no_insurer") > 0;
  const ubRows = currentInsurerRows(trackers);
  if (!insurerGaps) {
    for (const r of ubRows) {
      if (r.instanceKey && r.instanceKey !== "MINIJOB" && facts.insurers.length > 0 && !facts.insurers.includes(r.instanceKey)) {
        drafts.push({ rule: "R-E4", documentId: r.doc.id, instanceKey: r.instanceKey, scope: "live", params: { insurer: r.instanceKey } });
      }
    }
  }
  if (input.headcountAt && !insurerGaps && gap("employees_no_start") === 0 && gap("employees_no_type") === 0) {
    const e2 = e2Set(ubRows, docs, input.headcountAt.date, param("R-E2", "window_days", 21));
    const pgrParam = rules.get("R-E2")?.params?.pgr_exclude;
    const pgrExclude = Array.isArray(pgrParam) ? pgrParam.map(String) : PGR_NOT_VIA_INSURER;
    // Считаем тех, за кого взносы идут через кассу (PGR, иначе тип занятости).
    const counted = input.headcountAt.rows.filter((r) => paysViaInsurer(r, pgrExclude));
    if (e2) {
      const app = counted.reduce((n, r) => n + r.headcount, 0);
      if (Math.abs(e2.sum - app) > param("R-E2", "tolerance", 2)) {
        drafts.push({
          rule: "R-E2",
          scope: "live",
          params: { docs: e2.sum, app, date: input.headcountAt.date },
          ident: { docs: e2.sum, app, date: input.headcountAt.date },
        });
      }
      for (const { row, count } of e2.rows) {
        const inApp = counted.filter((h) => h.insurer_code === row.instanceKey).reduce((n, h) => n + h.headcount, 0);
        if (inApp !== count) {
          drafts.push({
            rule: "R-E9",
            documentId: row.doc.id,
            instanceKey: row.instanceKey,
            scope: "live",
            params: { insurer: row.instanceKey ?? "", docs: count, app: inApp },
          });
        }
      }
    }
  }

  // ── E5: тяжёлые машины и лицензия есть — можно вариант A ──
  if (facts.heavyVehicles === true && hasLive(trackers, ["GUEKG", "EU_LIZENZ"]) && profile?.bnetza_route !== "license") {
    drafts.push({ rule: "R-E5", scope: "live", params: {}, ident: { route: profile?.bnetza_route ?? "" } });
  }

  // ── E10: GF в выписке HRA против профиля ──
  const hra = currentDoc(trackers, docs, "HRA");
  const activeDirectors = input.directors.filter((g) => (!g.until || g.until >= today) && (!g.since || g.since <= today));
  // GF в профиль ещё не внесены — это пробел данных (строка трекера), не расхождение.
  if (hra?.extracted?.directors?.length && activeDirectors.length > 0) {
    const active = activeDirectors;
    const inApp = new Set(active.map((g) => normalizeCompanyName(g.full_name)));
    const inHra = new Set(hra.extracted.directors.map(normalizeCompanyName));
    const onlyHra = hra.extracted.directors.filter((n) => !inApp.has(normalizeCompanyName(n)));
    const onlyApp = active.filter((g) => !inHra.has(normalizeCompanyName(g.full_name))).map((g) => g.full_name);
    if (onlyHra.length || onlyApp.length) {
      drafts.push({
        rule: "R-E10",
        documentId: hra.id,
        scope: "live",
        params: { hra: onlyHra.join(", ") || "—", app: onlyApp.join(", ") || "—" },
        ident: { hra: [...onlyHra].sort(), app: [...onlyApp].sort() },
      });
    }
  }

  // ── E13: субподрядчик без PQ-номера ──
  if (listApplies(trackers, "PQKEP") || listApplies(trackers, "AUFTRAGGEBER")) {
    for (const s of input.subcontractors) {
      if (s.archived_at || s.pq_reg_nr.trim()) continue;
      drafts.push({ rule: "R-E13", instanceKey: s.id, scope: "live", params: { name: s.name } });
    }
  }

  // ── F1: PQ-KEP без BNetzA ──
  if (listApplies(trackers, "PQKEP") && !facts.bnetzaFiled && !hasLive(trackers, ["BNETZA_AV"])) {
    drafts.push({ rule: "R-F1", scope: "live", banner: true, lists: ["PQKEP"] });
  }

  // ── F4: заявка подана, Führungszeugnis GF не заказан (только вариант «документы») ──
  if (facts.bnetzaFiled && facts.route === "documents") {
    for (const g of input.directors) {
      if ((g.until && g.until < today) || (g.since && g.since > today) || g.fz_ordered_on) continue;
      drafts.push({ rule: "R-F4", instanceKey: g.id, scope: "live", params: { name: g.full_name } });
    }
  }

  // ── F5: ключевые данные фирмы изменились — сообщить ──
  // Висит до «Сообщил» (отклонение), окно — от даты, когда изменение внесли:
  // GF, внесённый задним числом, тоже требует сообщения (QA этапа 4, п. 2).
  const f5Days = param("R-F5", "days", 365);
  const pqWorkdays = param("R-F5", "pq_workdays", 10);
  // PQ-KEP — от статуса BNetzA не зависит: при ДЕЙСТВУЮЩЕМ сертификате любое
  // изменение сообщается туда за 10 Werktage (владелец 29.09). Изменение до
  // выдачи действующего сертификата в нём уже учтено. Номер PQ без документа
  // сертификата — фирма в PQ (сертификат просто не загружен).
  const pqCert = newestOk(docs, "PQ_CERT");
  const pqCertValid = pqCert !== null && (!pqCert.valid_until || pqCert.valid_until >= today);
  const inPq = pqCertValid || (pqCert === null && Boolean(profile?.pq_reg_nr.trim()));
  const pqSince = pqCertValid ? (pqCert!.issued_on ?? null) : null;
  // BNetzA: до подачи сообщать некуда (данные уйдут в заявку на день экспорта);
  // после подачи — «подана», «принята», «внесена» — сообщать сразу (владелец 29.09).
  const filedSince = profile?.bnetza_applied_on ?? null;
  const f5: { key: string; field: string; from: string; to: string; date: string; noticed: string; lastAt?: string }[] = [];
  for (const c of keyChanges) {
    // Первое заполнение и очистка поля — не изменение фирмы, сообщать не о чем.
    if (c.field === "betriebsnummer" || !c.from.trim() || !c.to.trim()) continue;
    f5.push({ ...c, noticed: c.date });
  }
  for (const g of input.directors) {
    if (g.since && g.since <= today) {
      const noticed = maxDate(g.since, g.created_at ? berlinDate(g.created_at) : g.since);
      f5.push({ key: `gf:${g.id}:since`, field: "director_in", from: "—", to: g.full_name, date: g.since, noticed });
    }
    if (g.until && g.until <= today) {
      const noticed = maxDate(g.until, g.updated_at ? berlinDate(g.updated_at) : g.until);
      f5.push({ key: `gf:${g.id}:until`, field: "director_out", from: g.full_name, to: "—", date: g.until, noticed });
    }
  }
  for (const c of f5) {
    if (daysBetween(c.noticed, today) > f5Days) continue;
    // Изменение до подачи / до входа в PQ уже в самой заявке — сообщать не о чем.
    const lists = [
      ...(inPq && (!pqSince || c.date >= pqSince) ? ["PQKEP"] : []),
      ...(facts.bnetzaFiled && (!filedSince || c.date >= filedSince) ? ["BNETZA"] : []),
    ];
    if (lists.length === 0) continue;
    const pqUntil = addWerktage(c.date, pqWorkdays);
    drafts.push({
      rule: "R-F5",
      instanceKey: c.key,
      scope: "live",
      lists,
      params: {
        field: c.field,
        date: c.date,
        from: c.from || "—",
        to: c.to || "—",
        pqUntil,
        overdue: lists.includes("PQKEP") && today > pqUntil ? 1 : 0,
        ...(c.lastAt ? { lastAt: c.lastAt } : {}),
      },
      ident: { key: c.key },
    });
  }

  // ── F6: юрлицо без ELSTER до подачи ──
  if (profile && profile.legal_form_code && ELSTER_LEGAL_FORMS.has(profile.legal_form_code) && !profile.elster_ready && !facts.bnetzaFiled) {
    drafts.push({ rule: "R-F6", scope: "live", params: {}, ident: { status: profile.bnetza_status } });
  }

  // ── F8: заявка принята — заказчика не сообщили (Vfg. 42/2026 Z. 2) ──
  if (profile && (profile.bnetza_status === "provisional" || profile.bnetza_status === "registered") && !profile.bnetza_customer_reported_on) {
    drafts.push({ rule: "R-F8", scope: "live", params: {}, ident: { status: profile.bnetza_status } });
  }

  return finalize(drafts, rules);
}

const maxDate = (a: string, b: string) => (a > b ? a : b);

function newestOk(docs: readonly RuleDoc[], type: string): RuleDoc | null {
  let best: RuleDoc | null = null;
  for (const d of docs) {
    if (d.doc_type !== type || d.status !== "ok") continue;
    // Тот же порядок версий, что у трекеров (T1): иначе трекер и находки
    // смотрели бы на разные документы.
    if (!best || compareVersions(d, best) > 0) best = d;
  }
  return best;
}

function currentDoc(trackers: Tracker[], docs: readonly RuleDoc[], type: string): RuleDoc | null {
  for (const tr of trackers) {
    for (const it of tr.items) {
      for (const r of it.rows) {
        if (r.doc?.doc_type === type && (r.state === "ok" || r.state === "expiring" || r.state === "problem")) {
          return docs.find((d) => d.id === r.doc!.id) ?? null;
        }
      }
    }
  }
  return null;
}

type InsurerRow = { instanceKey: string | null; state: string; doc: RuleDoc };

/** Текущие справки касс — по одной на кассу (строки трекеров, без повторов по спискам). */
function currentInsurerRows(trackers: Tracker[]): InsurerRow[] {
  const byKey = new Map<string, InsurerRow>();
  for (const tr of trackers) {
    for (const it of tr.items) {
      if (!it.docTypes.includes("UB_KK")) continue;
      for (const r of it.rows) {
        if (!r.doc || !r.instanceKey || r.state === "historic" || r.state === "marked") continue;
        if (!byKey.has(r.instanceKey)) byKey.set(r.instanceKey, { instanceKey: r.instanceKey, state: r.state, doc: r.doc as RuleDoc });
      }
    }
  }
  return [...byKey.values()];
}

/**
 * Согласованный набор справок для E2: все кассы фирмы (без Minijob-Zentrale)
 * закрыты действующей подтверждённой справкой с числом сотрудников, выданы в
 * окне `windowDays` друг от друга, и самая поздняя — та дата, на которую
 * посчитана численность. Иначе E2 молчит (п. 8): сумма июньских справок с
 * одной октябрьской — не сверка.
 */
function e2Set(
  rows: InsurerRow[],
  docs: readonly RuleDoc[],
  date: string,
  windowDays: number,
): { sum: number; rows: { row: InsurerRow; count: number }[] } | null {
  const own = rows.filter((r) => r.instanceKey !== "MINIJOB");
  if (own.length === 0) return null;
  const out: { row: InsurerRow; count: number }[] = [];
  const dates: string[] = [];
  for (const r of own) {
    if (r.state !== "ok" && r.state !== "expiring") return null;
    const d = docs.find((x) => x.id === r.doc.id);
    const n = d?.extracted?.employee_count;
    if (!d || d.status !== "ok" || typeof n !== "number" || !d.issued_on) return null;
    dates.push(d.issued_on);
    out.push({ row: r, count: n });
  }
  dates.sort();
  if (dates[dates.length - 1] !== date) return null;
  if (daysBetween(dates[0], dates[dates.length - 1]) > windowDays) return null;
  return { sum: out.reduce((s, x) => s + x.count, 0), rows: out };
}

/** Дата численности для E2 — самая поздняя выдача текущих справок касс. */
export function e2HeadcountDate(trackers: Tracker[], docs: readonly RuleDoc[]): string | null {
  let latest: string | null = null;
  for (const r of currentInsurerRows(trackers)) {
    if (r.instanceKey === "MINIJOB") continue;
    const d = docs.find((x) => x.id === r.doc.id);
    if (d?.issued_on && (!latest || d.issued_on > latest)) latest = d.issued_on;
  }
  return latest;
}

function finalize(drafts: Draft[], rules: ReadonlyMap<string, RuleConfig>): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const dr of drafts) {
    const cfg = rules.get(dr.rule);
    if (!cfg?.enabled) continue;
    // Списки: правило с фиксированными списками — пересечение с теми, где
    // документ засчитан (или сами списки правила, если документ не в трекере).
    const own = dr.lists ?? [];
    const lists = cfg.lists.length ? (own.length ? own.filter((l) => cfg.lists.includes(l)) : [...cfg.lists]) : own;
    if (cfg.lists.length && own.length && lists.length === 0) continue;
    const params = dr.params ?? {};
    const hash = findingHash({ ...(dr.ident ?? params), blocking: cfg.blocking });
    const key = `${dr.rule}|${dr.documentId ?? ""}|${dr.instanceKey ?? ""}|${hash}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      rule: dr.rule,
      severity: dr.severity ?? cfg.severity,
      lists,
      documentId: dr.documentId ?? null,
      instanceKey: dr.instanceKey ?? null,
      params,
      blocking: cfg.blocking,
      dismissBy: dr.banner ? "none" : cfg.dismiss_by,
      scope: dr.scope ?? "live",
      banner: dr.banner ?? false,
      hash,
    });
  }
  return out;
}

/** Действующее отклонение находки (правило + документ + экземпляр + хеш). */
export function dismissalFor(f: Finding, dismissals: readonly Dismissal[]): Dismissal | null {
  return (
    dismissals.find(
      (d) =>
        !d.revoked_at &&
        d.rule_code === f.rule &&
        (d.document_id ?? null) === f.documentId &&
        (d.instance_key ?? null) === f.instanceKey &&
        d.params_hash === f.hash,
    ) ?? null
  );
}

const SEVERITY_RANK: Record<RuleSeverity, number> = { critical: 0, warning: 1, info: 2 };

export function sortFindings<T extends Finding>(list: T[]): T[] {
  return [...list].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.rule.localeCompare(b.rule));
}
