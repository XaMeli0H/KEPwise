const UMLAUTS: Record<string, string> = { Ä: "Ae", Ö: "Oe", Ü: "Ue", ä: "ae", ö: "oe", ü: "ue", ß: "ss" };

/** Имя загрузки — только ASCII: умлауты по-немецки, прочий не-ASCII отбрасывается. */
function toAscii(s: string): string {
  return s.replace(/[ÄÖÜäöüß]/g, (c) => UMLAUTS[c]).replace(/[^\x00-\x7F]/g, "");
}

/**
 * Имя файла одно на всех языках: Fahrzeugakte — термин рынка, номер машины ищется глазами.
 * Номер — первая часть subject с цифрой, кроме «№ …» (номер в парке); всё, кроме букв,
 * цифр и дефиса, схлопывается в дефис — кавычки и слэши в имя загрузки не попадут.
 */
export function dossierFileName(doc: { subject: string }, format: "pdf" | "xlsx", today: string): string {
  const plate = doc.subject.split("·").map((s) => s.trim()).find((s) => /\d/.test(s) && !s.startsWith("№")) ?? "vehicle";
  const safe = toAscii(plate).replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "vehicle";
  return `Fahrzeugakte_${safe}_${today}.${format}`;
}
