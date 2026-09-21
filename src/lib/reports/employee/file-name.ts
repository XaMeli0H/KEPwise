const UMLAUTS: Record<string, string> = { Ä: "Ae", Ö: "Oe", Ü: "Ue", ä: "ae", ö: "oe", ü: "ue", ß: "ss" };

/** Имя загрузки — только ASCII: умлауты по-немецки, прочий не-ASCII отбрасывается. */
function toAscii(s: string): string {
  return s.replace(/[ÄÖÜäöüß]/g, (c) => UMLAUTS[c]).replace(/[^\x00-\x7F]/g, "");
}

/**
 * Имя файла одно на всех языках: Personalakte — термин рынка, человек ищется по имени
 * глазами. Берётся первая часть subject (ФИО); всё, кроме букв, цифр и дефиса,
 * схлопывается в дефис — кавычки и слэши в имя загрузки не попадут. Имя, целиком
 * выпавшее из ASCII (кириллица, турецкие буквы), даёт запасное `employee`: файл
 * без имени лучше, чем файл с именем `_`.
 */
export function employeeDossierFileName(doc: { subject: string }, format: "pdf" | "xlsx", today: string): string {
  const name = doc.subject.split("·")[0]?.trim() ?? "";
  const safe = toAscii(name).replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "employee";
  return `Personalakte_${safe}_${today}.${format}`;
}
