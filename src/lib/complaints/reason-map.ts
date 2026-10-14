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

const REASONS: [string, ComplaintKind][] = [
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
].map(([r, k]) => [norm(r), k as ComplaintKind]);

const INFO_CATEGORY = norm("Service Qualität – Info");

/** Подсказка типа по таблице GLS (ТЗ 5.3). Только GLS; неизвестное — null. Тип подтверждает человек. */
export function suggestKind(carrier: string, category: string, reason: string): ComplaintKind | null {
  if (norm(carrier) !== "gls") return null;
  const r = norm(reason);
  if (r) {
    for (const [known, kind] of REASONS) {
      // префикс: текст в письме GLS бывает обрезан
      if (r === known || (r.length >= 12 && known.startsWith(r)) || r.startsWith(known)) return kind;
    }
  }
  if (norm(category) === INFO_CATEGORY) return "information";
  return null;
}
