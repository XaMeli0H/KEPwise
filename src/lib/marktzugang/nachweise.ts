// src/lib/marktzugang/nachweise.ts — правила обновления документов Marktzugang. No I/O.
//
// Список ведётся от листа заказчика «Dokument / Unterlagen — Unternehmer»
// (GLS/DPD). С 14.09 в нём 14 позиций (владелец убрал 18 неприменимых), две
// группы: 1–6 нужны и для договора, и для ad-hoc; 7–14 только для договора.
// Названия — немецкие, одинаковы во всех локалях: документ должен узнаваться по
// имени (глоссарий).
import type { ActiveMaDocumentType, MaDocumentType, VehicleClass } from "@/types/database";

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

// Record<ActiveMaDocumentType, …> — компилятор требует все позиции: новая
// позиция без строки здесь = ошибка сборки, а не TypeError на проде.
//
// 14.09 владелец сократил лист с 32 позиций до 14: остальные для его заказчиков
// не требуются. Значения из базы НЕ убираем (`check` в 137 их по-прежнему
// разрешает) — уже загруженные документы останутся на месте и не потеряются,
// просто перестанут числиться обязательными. Номера пересчитаны подряд: список
// больше не транскрипция бумаги на 32 строки, а наш перечень.
export const NACHWEIS_RULES: Record<ActiveMaDocumentType, NachweisRule> = {
  // Нужны и для договора, и для ad-hoc.
  briefbogen: { no: 1, group: "both", cycle: "on_change", warnDays: 30, title: "Briefbogen (inkl. Steuer-Nr und USt-ID)" },
  gewerbeanmeldung: { no: 2, group: "both", cycle: "on_change", warnDays: 30, title: "Gewerbeanmeldung" },
  bonitaet: { no: 3, group: "both", cycle: "yearly", warnDays: 30, title: "Bonitätsauskunft" },
  bnetza: { no: 4, group: "both", cycle: "on_change", warnDays: 30, title: "Bundesnetzagentur (Anbieterverzeichnis)" },
  eu_lizenz: { no: 5, group: "both", cycle: "until_expiry", warnDays: 60, title: "EU-Lizenz" },
  // Раз в полгода (решение владельца 14.09): выписка стареет быстрее года.
  handelsregister: { no: 6, group: "both", cycle: "half_yearly", warnDays: 30, title: "Handelsregisterauszug" },
  // Только для договора.
  gzr: { no: 7, group: "contract", cycle: "yearly", warnDays: 30, title: "Gewerbezentralregister" },
  fuehrungszeugnis: { no: 8, group: "contract", cycle: "yearly", warnDays: 30, title: "Führungszeugnis für den Frachtführer" },
  vorsteuerabzug: { no: 9, group: "contract", cycle: "on_change", warnDays: 30, title: "Vorsteuerabzugsberechtigung" },
  ubb_bg: { no: 10, group: "contract", cycle: "half_yearly", warnDays: 30, title: "Qualifizierte UBB der BG" },
  ihk: { no: 11, group: "contract", cycle: "yearly", warnDays: 30, title: "Bescheinigung IHK" },
  pq: { no: 12, group: "contract", cycle: "until_expiry", warnDays: 60, title: "PQ" },
  finanzamt_unbedenklichkeit: { no: 13, group: "contract", cycle: "half_yearly", warnDays: 30, title: "Bescheinigung in Steuersachen" },
  krankenkasse_unbedenklichkeit: { no: 14, group: "contract", cycle: "half_yearly", warnDays: 30, title: "Unbedenklichkeitsbescheinigung Krankenkasse" },
};
/** «2. Gewerbeanmeldung» — имя с номером, единое для карточки, отчёта и напоминаний. */
export function nachweisTitle(docType: MaDocumentType): string {
  const rule = ruleOf(docType);
  // Позиция снята с листа, а документ в базе остался — показываем ключ, а не
  // падаем: человек должен увидеть, что за файл лежит.
  return rule ? `${rule.no}. ${rule.title}` : docType;
}

/** Правило типа; undefined — позиция снята с листа, но документ в базе остался. */
export function ruleOf(docType: MaDocumentType): NachweisRule | undefined {
  return (NACHWEIS_RULES as Partial<Record<MaDocumentType, NachweisRule>>)[docType];
}

/** Типы, у которых срок вводится вручную (лицензии, страховки, PQ). */
export const UNTIL_EXPIRY_TYPES: ActiveMaDocumentType[] = (Object.keys(NACHWEIS_RULES) as ActiveMaDocumentType[]).filter(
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
  /** Любой тип из базы: снятые 14.09 позиции остались в уже загруженных строках. */
  doc_type: MaDocumentType;
  issued_on: string;
  valid_until: string | null;
  /** «gibts nicht» на листе: позиция закрыта без документа (137). */
  state?: "provided" | "not_applicable";
};

/** Дата, до которой справка действительна; null = срока нет (on_change / неизвестен). */
export function nachweisValidUntil(doc: NachweisDoc): string | null {
  if (doc.state === "not_applicable") return null;
  const rule = ruleOf(doc.doc_type);
  // Тип снят с листа — срока у него больше нет, но строка не должна ронять экран.
  if (!rule) return null;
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
    if (ruleOf(latest.doc_type)?.cycle === "until_expiry") return "missing";
    return "ok";
  }
  const days = daysBetween(today, until);
  if (days < 0) return "expired";
  if (days <= (ruleOf(latest.doc_type)?.warnDays ?? 30)) return "expiring";
  return "ok";
}

/** GüKG-Erlaubnis, EU-Lizenz и их контроль BALM нужны фирме, если в активном парке есть авто >3,5 т (N2/N3). */
export function isGueterkraftRequired(activeClasses: VehicleClass[]): boolean {
  return activeClasses.some((c) => c === "N2" || c === "N3");
}

const GUETERKRAFT_TYPES: MaDocumentType[] = ["eu_lizenz"];
/** Подтверждение BNetzA — нужно только после подачи заявления. */
export const REGISTRATION_TYPES: MaDocumentType[] = ["bnetza"];

/**
 * Нужен ли документ прямо сейчас.
 * - лицензии GüKG/EU и контроль BALM — только при авто >3,5 т в парке;
 * - подтверждение BNetzA и его контроль — после подачи заявления;
 * - всё остальное лист заказчика требует всегда; «у фирмы этого нет»
 *   (Gefahrgut, Beteiligungen…) человек отмечает записью not_applicable.
 */
export function isDocRequired(
  docType: ActiveMaDocumentType,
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
