// src/lib/insurance/kinds.ts — виды страховок немецкого рынка и их область.
//
// Список закрыт check-constraint'ом в базе (миграция 091), поэтому описан здесь
// один раз: и для выпадающего списка, и для группировки в разделе.
//
// Деление на области не формальность. Kfz-полис бывает на одну машину или на
// весь парк; Betriebshaftpflicht к машинам отношения не имеет вовсе. Показывать
// их вперемешку — значит заставлять человека каждый раз соображать заново.

export type InsuranceScope = "company" | "fleet" | "vehicle";

export type InsuranceKind =
  | "kfz_haftpflicht"
  | "kfz_teilkasko"
  | "kfz_vollkasko"
  | "verkehrshaftung"
  | "betriebshaftpflicht"
  | "rechtsschutz"
  | "inhalt"
  | "elektronik"
  | "vertrauensschaden"
  | "betriebsunterbrechung"
  | "cyber"
  | "do_versicherung"
  | "gebaeude"
  | "bg_verkehr"
  | "other";

export interface InsuranceKindInfo {
  kind: InsuranceKind;
  labelKey: string;
  /** Пояснение под названием: зачем этот полис. */
  hintKey: string;
  /** Где такой полис имеет смысл. */
  scopes: InsuranceScope[];
}

/** Порядок — по важности для курьерской фирмы, а не по алфавиту. */
export const INSURANCE_KINDS: InsuranceKindInfo[] = [
  // Обязательна по § 7a GüKG; подтверждение водитель обязан возить с собой.
  { kind: "verkehrshaftung", labelKey: "insKindVerkehrshaftung", hintKey: "insKindVerkehrshaftungHint", scopes: ["company"] },
  { kind: "betriebshaftpflicht", labelKey: "insKindBetriebshaftpflicht", hintKey: "insKindBetriebshaftpflichtHint", scopes: ["company"] },
  { kind: "kfz_haftpflicht", labelKey: "insHaftpflicht", hintKey: "insKindKfzHaftpflichtHint", scopes: ["fleet", "vehicle"] },
  { kind: "kfz_teilkasko", labelKey: "insTeilkasko", hintKey: "insKindKaskoHint", scopes: ["fleet", "vehicle"] },
  { kind: "kfz_vollkasko", labelKey: "insVollkasko", hintKey: "insKindKaskoHint", scopes: ["fleet", "vehicle"] },
  { kind: "rechtsschutz", labelKey: "insKindRechtsschutz", hintKey: "insKindRechtsschutzHint", scopes: ["company"] },
  { kind: "vertrauensschaden", labelKey: "insKindVertrauensschaden", hintKey: "insKindVertrauensschadenHint", scopes: ["company"] },
  { kind: "inhalt", labelKey: "insKindInhalt", hintKey: "insKindInhaltHint", scopes: ["company"] },
  { kind: "elektronik", labelKey: "insKindElektronik", hintKey: "insKindElektronikHint", scopes: ["company"] },
  { kind: "betriebsunterbrechung", labelKey: "insKindBetriebsunterbrechung", hintKey: "insKindBetriebsunterbrechungHint", scopes: ["company"] },
  { kind: "cyber", labelKey: "insKindCyber", hintKey: "insKindCyberHint", scopes: ["company"] },
  { kind: "do_versicherung", labelKey: "insKindDo", hintKey: "insKindDoHint", scopes: ["company"] },
  { kind: "gebaeude", labelKey: "insKindGebaeude", hintKey: "insKindGebaeudeHint", scopes: ["company"] },
  // Не страховка, а обязательное членство — но живёт в той же папке и имеет номер.
  { kind: "bg_verkehr", labelKey: "insKindBgVerkehr", hintKey: "insKindBgVerkehrHint", scopes: ["company"] },
  { kind: "other", labelKey: "optionOther", hintKey: "insKindOtherHint", scopes: ["company", "fleet", "vehicle"] },
];

const BY_KIND = new Map(INSURANCE_KINDS.map((k) => [k.kind, k]));

export function insuranceKindInfo(kind: string): InsuranceKindInfo | undefined {
  return BY_KIND.get(kind as InsuranceKind);
}

/** Виды, которые имеет смысл предлагать для выбранной области. */
export function kindsForScope(scope: InsuranceScope): InsuranceKindInfo[] {
  return INSURANCE_KINDS.filter((k) => k.scopes.includes(scope));
}

export function isInsuranceKind(value: unknown): value is InsuranceKind {
  return typeof value === "string" && BY_KIND.has(value as InsuranceKind);
}

/**
 * Уместен ли вид в этой области. Форма и так показывает только подходящие, но
 * запрос можно послать и мимо формы: страхование ответственности руководителя,
 * повешенное на конкретный фургон, — не поломка, а мусор, который потом никто
 * не объяснит.
 */
export function kindFitsScope(kind: string, scope: InsuranceScope): boolean {
  return BY_KIND.get(kind as InsuranceKind)?.scopes.includes(scope) ?? false;
}

/** Длина уточнения к виду полиса: это короткая метка в названии, не заметка. */
export const KIND_NOTE_MAX = 60;

/**
 * Название полиса в списках и карточке (29.10, заказ: несколько Betriebshaftpflicht —
 * офис, Werkstatt, общая). У «Прочего» уточнение и есть название; у остальных видов —
 * короткая приписка через тире: «Betriebshaftpflicht – Büro». Без уточнения — вид как раньше.
 * `kindLabel` — уже переведённое имя вида: функция без словаря, годится и серверу, и клиенту.
 */
export function policyTitle(kind: string, kindNote: string | null | undefined, kindLabel: string): string {
  const note = kindNote?.trim();
  if (!note) return kindLabel;
  return kind === "other" ? note : `${kindLabel} – ${note}`;
}
