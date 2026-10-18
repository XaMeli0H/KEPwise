import type { ComplaintKind } from "@/types/database";

/** Нормализация: регистр, пробелы, все виды тире, многоточие. */
function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‐-―−-]/g, "-")
    .replace(/…|\.{3}/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*-\s*/g, "-")
    .trim();
}

/** Причины Auftraggeber как в письмах (ТЗ 5.3) — и для подсказки типа, и для подсказок поля формы. */
const RAW_REASONS: [string, ComplaintKind][] = [
  ["Beschwerde Zusteller:in", "information"],
  ["Beschwerde Servicemitarbeiter:in", "information"],
  ["Empfänger:in hat Paket nicht entgegengenommen, unklar wie es zur Zustellung kam", "not_received"],
  ["Empfänger:in kennt Name/Adresse nicht, Zustellort in Nachbarschaft unbekannt", "not_received"],
  ["Paket an falscher Adresse zugestellt", "wrong_delivery"],
  ["Paket in Nachbarschaft falsch (und ohne ASE) abgestellt", "wrong_delivery"],
  ["Paket nicht am vereinbarten ASE Ort abgestellt", "ase_place"],
  ["Paket ohne gültige ASE abgestellt", "ase_place"],
  ["Empfänger:in war anwesend, Paket aber in PaketShop zugestellt", "parcelshop"],
  ["PaketShop kann Paket nicht finden", "parcelshop"],
  ["Paket darf nicht in PaketShop zugestellt werden", "parcelshop"],
  ["PaketShop zu weit entfernt", "parcelshop"],
  ["Empfänger:in war anwesend, Paket aber nicht zugestellt", "not_delivered"],
  ["Umverfügung (online) nicht beachtet", "redirect_ignored"],
  ["Keine Abholung", "pickup"],
  ["P&S/P&R-Service", "pickup"],
];

const REASONS: [string, ComplaintKind][] = RAW_REASONS.map(([r, k]) => [norm(r), k]);

/** Подсказки поля «Ursache» в форме — тексты Auftraggeber как есть. */
export const CLIENT_REASON_SUGGESTIONS: readonly string[] = RAW_REASONS.map(([r]) => r);

/** Подсказки поля «Kategorie» — категории, встречающиеся в Task Report. */
export const CLIENT_CATEGORY_SUGGESTIONS: readonly string[] = ["POD Unstimmigkeit", "Service Qualität – Info", "Zustellung", "Abholung"];

const INFO_CATEGORY = norm("Service Qualität – Info");

/**
 * Подсказка типа по таблице причин (ТЗ 5.3); неизвестное — null. Тип подтверждает человек.
 * Работает при любом перевозчике (спек П.4): другой таблицы нет, а молча пропавший
 * автоподбор хуже подсказки, которую человек поправит.
 */
export function suggestKind(category: string, reason: string): ComplaintKind | null {
  const r = norm(reason);
  if (r) {
    for (const [known, kind] of REASONS) {
      // префикс: текст в письме заказчика бывает обрезан
      if (r === known || (r.length >= 12 && known.startsWith(r)) || r.startsWith(known)) return kind;
    }
  }
  if (norm(category) === INFO_CATEGORY) return "information";
  return null;
}
