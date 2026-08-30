// src/lib/marktzugang/nachweise.ts — правила обновления справок § 6 PostG. No I/O.
import type { MaDocumentType, VehicleClass } from "@/types/database";

export type NachweisCycle = "quarterly" | "yearly" | "on_change" | "until_expiry";
export type NachweisStatus = "ok" | "expiring" | "expired" | "missing" | "not_required";

// Record<MaDocumentType, …> — компилятор требует все девять типов: новый тип без
// строки здесь = ошибка сборки, а не TypeError на проде при первой загрузке.
// Циклы 12 мес у schuldnerverzeichnis/finanzamt/gemeindesteueramt и 3 мес у
// fuehrungszeugnis — конвенция KEPwise (закон срока не задаёт), см. maCycleConvention.
// Ровно 12 месяцев у zuverlaessigkeitsnachweis — прямо из § 6 Abs. 4 S. 2.
export const NACHWEIS_RULES: Record<MaDocumentType, { cycle: NachweisCycle; warnDays: number }> = {
  bnetza: { cycle: "on_change", warnDays: 30 },
  gewerbeanmeldung: { cycle: "on_change", warnDays: 30 },
  schuldnerverzeichnis: { cycle: "yearly", warnDays: 30 },
  finanzamt: { cycle: "yearly", warnDays: 30 },
  gemeindesteueramt: { cycle: "yearly", warnDays: 30 },
  erklaerung_strafverfahren: { cycle: "on_change", warnDays: 30 },
  fuehrungszeugnis: { cycle: "quarterly", warnDays: 14 },
  gueterkraft_lizenz: { cycle: "until_expiry", warnDays: 60 },
  zuverlaessigkeitsnachweis: { cycle: "yearly", warnDays: 60 },
};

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

type NachweisDoc = { doc_type: MaDocumentType; issued_on: string; valid_until: string | null };

/** Дата, до которой справка действительна; null = срока нет (on_change / неизвестен). */
export function nachweisValidUntil(doc: NachweisDoc): string | null {
  const rule = NACHWEIS_RULES[doc.doc_type];
  switch (rule.cycle) {
    case "quarterly":
      return addMonthsClamped(doc.issued_on, 3);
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
  const until = nachweisValidUntil(latest);
  if (until === null) {
    // until_expiry (сейчас — только gueterkraft_lizenz) без valid_until — это
    // недозаполненная запись, а не "срока нет": on_change-типы отдают null
    // легитимно (справка не протухает сама), но until_expiry обязан иметь дату.
    // Без этой ветки лицензия без даты была бы вечно "ok" в реестре, при этом
    // exemptionRoute() требует valid_until !== null для маршрута — те же данные
    // отвечали бы на один вопрос противоположно на двух поверхностях.
    if (NACHWEIS_RULES[latest.doc_type].cycle === "until_expiry") return "missing";
    return "ok";
  }
  const days = daysBetween(today, until);
  if (days < 0) return "expired";
  if (days <= NACHWEIS_RULES[latest.doc_type].warnDays) return "expiring";
  return "ok";
}

/** Güterkraftverkehrslizenz нужна фирме, если в активном парке есть авто >3,5 т (N2/N3). */
export function isGueterkraftRequired(activeClasses: VehicleClass[]): boolean {
  return activeClasses.some((c) => c === "N2" || c === "N3");
}

/** Имя справки → i18n-ключ. Единый источник для reminders, карточки и отчёта. */
export const MA_DOC_NAME_KEY: Record<MaDocumentType, string> = {
  bnetza: "maDocBnetza",
  gewerbeanmeldung: "maDocGewerbeanmeldung",
  schuldnerverzeichnis: "maDocSchuldnerverzeichnis",
  finanzamt: "maDocFinanzamt",
  gemeindesteueramt: "maDocGemeindesteueramt",
  erklaerung_strafverfahren: "maDocErklaerungStrafverfahren",
  fuehrungszeugnis: "maDocFuehrungszeugnis",
  gueterkraft_lizenz: "maDocGueterkraft",
  zuverlaessigkeitsnachweis: "maDocZuverlaessigkeit",
};

/**
 * Свежайшая запись каждого типа. Вход обязан быть отсортирован
 * issued_on desc, created_at desc — функция берёт первое вхождение на тип.
 * Прежние копии остаются в исходном списке и показываются как история.
 */
export function latestByType<T extends { doc_type: MaDocumentType }>(docs: T[]): Map<MaDocumentType, T> {
  const latest = new Map<MaDocumentType, T>();
  for (const d of docs) {
    if (!latest.has(d.doc_type)) latest.set(d.doc_type, d);
  }
  return latest;
}
