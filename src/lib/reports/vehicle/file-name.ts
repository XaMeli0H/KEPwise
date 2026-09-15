/**
 * Имя файла одно на всех языках: Fahrzeugakte — термин рынка, номер машины ищется глазами.
 * Номер — первая часть subject с цифрой, кроме «№ …» (номер в парке); всё, кроме букв,
 * цифр и дефиса, схлопывается в дефис — кавычки и слэши в имя загрузки не попадут.
 */
export function dossierFileName(doc: { subject: string }, format: "pdf" | "xlsx", today: string): string {
  const plate = doc.subject.split("·").map((s) => s.trim()).find((s) => /\d/.test(s) && !s.startsWith("№")) ?? "vehicle";
  const safe = plate.replace(/[^A-Za-z0-9ÄÖÜäöüß-]+/g, "-").replace(/^-+|-+$/g, "") || "vehicle";
  return `Fahrzeugakte_${safe}_${today}.${format}`;
}
