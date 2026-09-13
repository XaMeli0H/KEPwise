// src/lib/marktzugang/nachweise.ts — правила обновления документов Marktzugang. No I/O.
//
// С 13.09 (137) список — лист заказчика «Dokument / Unterlagen — Unternehmer»
// (GLS/DPD): 32 позиции в порядке бумаги, две группы (1–14 нужны и для договора,
// и для ad-hoc; 15–32 только для договора). Названия — немецкие, с листа,
// одинаковы во всех локалях (глоссарий: документ должен узнаваться по имени).
import type { MaDocumentType, VehicleClass } from "@/types/database";

export type NachweisCycle = "quarterly" | "half_yearly" | "yearly" | "on_change" | "until_expiry";
export type NachweisStatus = "ok" | "expiring" | "expired" | "missing" | "not_required";
export type NachweisGroup = "both" | "contract";

export interface NachweisRule {
  /** Номер на бумаге, 1–32. */
  no: number;
  group: NachweisGroup;
  cycle: NachweisCycle;
  warnDays: number;
  /** Немецкое название с листа заказчика. */
  title: string;
}

// Record<MaDocumentType, …> — компилятор требует все 32 позиции: новая позиция
// без строки здесь = ошибка сборки, а не TypeError на проде.
// Циклы (12 мес у справок, 6 мес у Unbedenklichkeit, until_expiry у лицензий
// и страховок) — конвенция KEPwise по практике заказчика; бумага сроков не задаёт.
export const NACHWEIS_RULES: Record<MaDocumentType, NachweisRule> = {
  briefbogen: { no: 1, group: "both", cycle: "on_change", warnDays: 30, title: "Briefbogen (inkl. Steuer-Nr und USt-ID)" },
  sanktionsliste: { no: 2, group: "both", cycle: "yearly", warnDays: 30, title: "Sanktionslistenabgleich" },
  internetcheck: { no: 3, group: "both", cycle: "yearly", warnDays: 30, title: "Internetcheck" },
  auftraggeber: { no: 4, group: "both", cycle: "on_change", warnDays: 30, title: "Infos zu anderen Auftraggebern" },
  beteiligungen: { no: 5, group: "both", cycle: "on_change", warnDays: 30, title: "Infos zu anderen Beteiligungen" },
  mitarbeiter_fahrzeuge: { no: 6, group: "both", cycle: "on_change", warnDays: 30, title: "Infos zu Mitarbeitern und Fahrzeugen" },
  gewerbeanmeldung: { no: 7, group: "both", cycle: "on_change", warnDays: 30, title: "Gewerbeanmeldung" },
  bonitaet: { no: 8, group: "both", cycle: "yearly", warnDays: 30, title: "Bonitätsauskunft einer anerkannten Auskunftei" },
  bnetza: { no: 9, group: "both", cycle: "on_change", warnDays: 30, title: "Bundesnetzagentur (Anbieterverzeichnis)" },
  bnetza_kontrolle: { no: 10, group: "both", cycle: "yearly", warnDays: 30, title: "Bundesnetzagentur — Kontrolle Anbieterverzeichnis" },
  guekg_erlaubnis: { no: 11, group: "both", cycle: "until_expiry", warnDays: 60, title: "Erlaubnisurkunde GüKG inkl. Gültigkeitsangabe" },
  eu_lizenz: { no: 12, group: "both", cycle: "until_expiry", warnDays: 60, title: "EU-Lizenz" },
  balm_kontrolle: { no: 13, group: "both", cycle: "yearly", warnDays: 30, title: "Lizenzkontrolle BALM" },
  handelsregister: { no: 14, group: "both", cycle: "yearly", warnDays: 30, title: "Handelsregisterauszug" },
  gesellschafterliste: { no: 15, group: "contract", cycle: "on_change", warnDays: 30, title: "Gesellschafterliste" },
  bg_mitgliedschaft: { no: 16, group: "contract", cycle: "yearly", warnDays: 30, title: "Mitgliedschaft Berufsgenossenschaft" },
  gzr: { no: 17, group: "contract", cycle: "yearly", warnDays: 30, title: "Gewerbezentralregister" },
  fuehrungszeugnis: { no: 18, group: "contract", cycle: "yearly", warnDays: 30, title: "Führungszeugnis für den Frachtführer" },
  vorsteuerabzug: { no: 19, group: "contract", cycle: "on_change", warnDays: 30, title: "Vorsteuerabzugsberechtigung" },
  ubb_bg: { no: 20, group: "contract", cycle: "yearly", warnDays: 30, title: "Qualifizierte UBB der BG" },
  ihk: { no: 21, group: "contract", cycle: "yearly", warnDays: 30, title: "Bescheinigung IHK" },
  betriebshaftpflicht: { no: 22, group: "contract", cycle: "until_expiry", warnDays: 60, title: "Betriebshaftpflichtversicherung" },
  verkehrshaftpflicht: { no: 23, group: "contract", cycle: "until_expiry", warnDays: 60, title: "Verkehrshaftpflichtversicherung" },
  kfz_haftpflicht: { no: 24, group: "contract", cycle: "until_expiry", warnDays: 60, title: "Kfz-Haftpflichtversicherung" },
  pq: { no: 25, group: "contract", cycle: "until_expiry", warnDays: 60, title: "PQ" },
  gefahrgut_beauftragter: { no: 26, group: "contract", cycle: "on_change", warnDays: 30, title: "Nennung Gefahrgutbeauftragter inkl. Schulung" },
  gg_bestellung: { no: 27, group: "contract", cycle: "on_change", warnDays: 30, title: "Bestellungsurkunde GG-Beauftragter" },
  finanzamt_unbedenklichkeit: { no: 28, group: "contract", cycle: "half_yearly", warnDays: 30, title: "Unbedenklichkeitsbestätigung Finanzamt" },
  krankenkasse_unbedenklichkeit: { no: 29, group: "contract", cycle: "half_yearly", warnDays: 30, title: "Unbedenklichkeitsbescheinigung Krankenkasse" },
  steuerberater: { no: 30, group: "contract", cycle: "yearly", warnDays: 30, title: "Bestätigungen Steuerberater (MiLoG, Arbeitszeiten, Abgaben)" },
  arbeitsschutz_koordinator: { no: 31, group: "contract", cycle: "on_change", warnDays: 30, title: "Koordinator & Stellvertreter Arbeits- und Gesundheitsschutz" },
  sv_nummer_ssr: { no: 32, group: "contract", cycle: "on_change", warnDays: 30, title: "Mitteilung der Sozialversicherungsnummer zwecks Beantragung der SSR-Nummer beim Bundesamt" },
};

/** «7. Gewerbeanmeldung» — имя с номером бумаги, единое для карточки, отчёта и напоминаний. */
export function nachweisTitle(docType: MaDocumentType): string {
  const rule = NACHWEIS_RULES[docType];
  return `${rule.no}. ${rule.title}`;
}

/** Типы, у которых срок вводится вручную (лицензии, страховки, PQ). */
export const UNTIL_EXPIRY_TYPES: MaDocumentType[] = (Object.keys(NACHWEIS_RULES) as MaDocumentType[]).filter(
  (dt) => NACHWEIS_RULES[dt].cycle === "until_expiry",
);

/** issued + months, день клампится к последнему дню месяца (30.11 + 3 мес = 28/29.02). */
export function addMonthsClamped(dateIso: string, months: number): string {
  const [y, m, d] = dateIso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total % 12; // 0-11
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const nd = Math.min(d, lastDay);
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

type NachweisDoc = {
  doc_type: MaDocumentType;
  issued_on: string;
  valid_until: string | null;
  /** «gibts nicht» на листе: позиция закрыта без документа (137). */
  state?: "provided" | "not_applicable";
};

/** Дата, до которой справка действительна; null = срока нет (on_change / неизвестен). */
export function nachweisValidUntil(doc: NachweisDoc): string | null {
  if (doc.state === "not_applicable") return null;
  const rule = NACHWEIS_RULES[doc.doc_type];
  switch (rule.cycle) {
    case "quarterly":
      return addMonthsClamped(doc.issued_on, 3);
    case "half_yearly":
      return addMonthsClamped(doc.issued_on, 6);
    case "yearly":
      return addMonthsClamped(doc.issued_on, 12);
    case "until_expiry":
      return doc.valid_until;
    case "on_change":
      return null;
  }
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

export function nachweisStatus(
  latest: NachweisDoc | null,
  today: string,
  required: boolean,
): NachweisStatus {
  if (!required) return "not_required";
  if (!latest) return "missing";
  // «gibts nicht» — человек отметил, что позиции у фирмы нет: закрыта без файла.
  if (latest.state === "not_applicable") return "not_required";
  const until = nachweisValidUntil(latest);
  if (until === null) {
    // until_expiry без valid_until — это недозаполненная запись, а не «срока
    // нет»: on_change-типы отдают null легитимно (справка не протухает сама),
    // но лицензия или страховка обязаны иметь дату — иначе они были бы вечно
    // «ok» и молча истекли бы без единого предупреждения.
    if (NACHWEIS_RULES[latest.doc_type].cycle === "until_expiry") return "missing";
    return "ok";
  }
  const days = daysBetween(today, until);
  if (days < 0) return "expired";
  if (days <= NACHWEIS_RULES[latest.doc_type].warnDays) return "expiring";
  return "ok";
}

/** GüKG-Erlaubnis, EU-Lizenz и их контроль BALM нужны фирме, если в активном парке есть авто >3,5 т (N2/N3). */
export function isGueterkraftRequired(activeClasses: VehicleClass[]): boolean {
  return activeClasses.some((c) => c === "N2" || c === "N3");
}

const GUETERKRAFT_TYPES: MaDocumentType[] = ["guekg_erlaubnis", "eu_lizenz", "balm_kontrolle"];
/** Позиции 9–10: подтверждение BNetzA и его контроль — нужны только после подачи заявления. */
export const REGISTRATION_TYPES: MaDocumentType[] = ["bnetza", "bnetza_kontrolle"];

/**
 * Нужен ли документ прямо сейчас.
 * - лицензии GüKG/EU и контроль BALM — только при авто >3,5 т в парке;
 * - подтверждение BNetzA и его контроль — после подачи заявления;
 * - всё остальное лист заказчика требует всегда; «у фирмы этого нет»
 *   (Gefahrgut, Beteiligungen…) человек отмечает записью not_applicable.
 */
export function isDocRequired(
  docType: MaDocumentType,
  opts: { gueterkraftRequired: boolean; registrationStarted: boolean },
): boolean {
  if (GUETERKRAFT_TYPES.includes(docType)) return opts.gueterkraftRequired;
  if (REGISTRATION_TYPES.includes(docType)) return opts.registrationStarted;
  return true;
}

/**
 * Свежайшая запись каждого типа. Вход обязан быть отсортирован
 * issued_on desc, created_at desc — функция берёт первое вхождение на тип.
 * Прежние записи остаются в исходном списке и показываются как история.
 *
 * Исключение — «Nicht zutreffend»: markMaNotApplicable пишет issued_on = день
 * отметки, и в сортировке по issued_on она встаёт выше документа, выданного
 * раньше, но загруженного ПОЗЖЕ («отметили „нет“, потом бумага нашлась»).
 * Такой документ (state provided, created_at позже) вытесняет отметку.
 */
export function latestByType<
  T extends { doc_type: MaDocumentType; created_at: string; state?: "provided" | "not_applicable" },
>(docs: T[]): Map<MaDocumentType, T> {
  const latest = new Map<MaDocumentType, T>();
  for (const d of docs) {
    const current = latest.get(d.doc_type);
    if (!current) {
      latest.set(d.doc_type, d);
      continue;
    }
    if (current.state === "not_applicable" && d.state !== "not_applicable" && d.created_at > current.created_at) {
      latest.set(d.doc_type, d);
    }
  }
  return latest;
}
