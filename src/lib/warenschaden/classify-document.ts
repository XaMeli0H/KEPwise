// Что за бумага перед нами — по первым словам текстового слоя, без ИИ.
import type { WarenschadenFileKind } from "@/types/database";

export function classifyDocumentText(lines: string[]): WarenschadenFileKind {
  const has = (w: string) => lines.some((l) => l.includes(w));
  if (has("Haftungsanerkenntnis")) return "uhb";
  if (has("Task Report")) return "task_report";
  if (has("Paketdaten") && has("Pakethistorie")) return "paketdaten";
  if (has("Rechtlich verpflichtende Erklärung")) return "rve";
  if ((has("Invoice") || has("Rechnung")) && (has("Total") || has("Summe"))) return "invoice";
  return "other";
}

/** Номер посылки из текста: «Paketnummer:», «Referenz-Nr.:», «GLS Paketnummer». */
export function parcelFromText(lines: string[]): string | undefined {
  for (const l of lines) {
    const m = l.match(/(?:Paketnummer:?|Referenz-Nr\.:?)\s*(\d{11,12})\b/);
    if (m) return m[1];
  }
  return undefined;
}

/** Номер посылки из имени файла — первая группа из 11–12 цифр. */
export function parcelFromFileName(name: string): string | undefined {
  return name.match(/(?<!\d)\d{11,12}(?!\d)/)?.[0];
}
