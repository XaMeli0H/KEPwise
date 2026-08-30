// src/lib/marktzugang/exemptions.ts — маршруты освобождения § 6 Abs. 4 PostG. No I/O.
//
// Abs. 4 S. 1: Erlaubnis nach GüKG или EU-Gemeinschaftslizenz освобождает от Abs. 2 и 3.
// Abs. 4 S. 2: Zuverlässigkeitsnachweis аккредитованной по § 9 Abs. 1 инстанции,
//              не старше двенадцати месяцев, освобождает от Abs. 2 S. 1 и Abs. 3.
//
// Трактовка консервативная: оба маршрута снимают только СПРАВКИ (Abs. 2 S. 1 Nr. 1-4
// и Abs. 3). Сведения о парке и занятых (Abs. 2 S. 2) остаются обязательными при
// любом маршруте — недосбор данных опаснее пересбора, а для Abs. 1 они всё равно нужны.
import type { MaDocumentType } from "@/types/database";
import { addMonthsClamped } from "./nachweise";

export type ExemptionRoute = "gueterkraft" | "zuverlaessigkeit" | "none";

/** Ровно те справки, от которых освобождает Abs. 4: Abs. 2 S. 1 Nr. 1-4 и Abs. 3. */
export const EXEMPTIBLE_TYPES: MaDocumentType[] = [
  "gewerbeanmeldung",
  "schuldnerverzeichnis",
  "finanzamt",
  "gemeindesteueramt",
  "erklaerung_strafverfahren",
  "fuehrungszeugnis",
];

export const EXEMPTION_LABEL_KEY: Record<ExemptionRoute, string> = {
  none: "maExemptionNone",
  gueterkraft: "maExemptionGueterkraft",
  zuverlaessigkeit: "maExemptionZuverlaessigkeit",
};

export type ExemptionDoc = {
  doc_type: MaDocumentType;
  issued_on: string;
  valid_until: string | null;
};

/**
 * Действующий маршрут освобождения. Лицензия сильнее сертификата: она освобождает
 * от Abs. 2 целиком, а не только от Satz 1, и не протухает через 12 месяцев.
 * Лицензия без valid_until маршрута НЕ даёт — без даты окончания срок молча
 * отключился бы и освобождение стало бы вечным.
 */
export function exemptionRoute(docs: ExemptionDoc[], today: string): ExemptionRoute {
  const hasLicence = docs.some(
    (d) => d.doc_type === "gueterkraft_lizenz" && d.valid_until !== null && d.valid_until >= today,
  );
  if (hasLicence) return "gueterkraft";

  const hasCertificate = docs.some(
    (d) =>
      d.doc_type === "zuverlaessigkeitsnachweis" && addMonthsClamped(d.issued_on, 12) >= today,
  );
  if (hasCertificate) return "zuverlaessigkeit";

  return "none";
}

/**
 * Нужен ли документ прямо сейчас.
 * - gueterkraft_lizenz нужна, если в активном парке есть авто >3,5 т ИЛИ она сейчас
 *   держит маршрут освобождения (route === "gueterkraft") — иначе документ, на
 *   котором держится действующее освобождение, перестал бы отслеживаться и молча
 *   истёк бы без единого предупреждения (warnDays: 60 иначе недостижим);
 * - zuverlaessigkeitsnachweis — альтернативный маршрут, обязанностью не бывает,
 *   КРОМЕ случая, когда он сам сейчас держит маршрут (route === "zuverlaessigkeit") —
 *   по той же причине, что и выше;
 * - bnetza (подтверждение из ведомства) осмысленно требовать лишь после подачи.
 */
export function isDocRequired(
  docType: MaDocumentType,
  route: ExemptionRoute,
  opts: { gueterkraftRequired: boolean; registrationStarted: boolean },
): boolean {
  if (docType === "gueterkraft_lizenz") return opts.gueterkraftRequired || route === "gueterkraft";
  if (docType === "zuverlaessigkeitsnachweis") return route === "zuverlaessigkeit";
  if (docType === "bnetza") return opts.registrationStarted;
  if (route === "none") return true;
  return !EXEMPTIBLE_TYPES.includes(docType);
}
