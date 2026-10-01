// src/lib/reports/personalfragebogen/file-name.ts — имя скачанного бланка.
//
// Одно на всех языках: Personalfragebogen — термин рынка, файл открывает
// Lohnbüro, а человек ищет его в «Загрузках» по фамилии. Только ASCII: имя
// уходит и в ключ объекта Storage, и в content-disposition подписанной ссылки.

const UMLAUTS: Record<string, string> = { Ä: "Ae", Ö: "Oe", Ü: "Ue", ä: "ae", ö: "oe", ü: "ue", ß: "ss" };
/** Буквы без составной формы в Unicode — NFD их не разложит. */
const PLAIN: Record<string, string> = { ł: "l", Ł: "L", ı: "i", đ: "d", Đ: "D", ø: "o", Ø: "O" };

/**
 * Умлауты — по-немецки (Müller → Mueller), остальная диакритика снимается
 * (Ștefan → Stefan, Wałęsa → Walesa): штат пилотных фирм наполовину из Румынии
 * и Польши, и выбрасывать букву целиком («tefan») нельзя. Что осталось вне
 * ASCII (кириллица), отбрасывается.
 */
function part(s: string): string {
  return (s ?? "")
    .replace(/[ÄÖÜäöüß]/g, (c) => UMLAUTS[c])
    .replace(/[łŁıđĐøØ]/g, (c) => PLAIN[c])
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x00-\x7F]/g, "")
    .replace(/[^A-Za-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** `Personalfragebogen_<Nachname>_<Vorname>.pdf`; пустые части пропускаются. */
export function personalfragebogenFileName(last: string, first: string): string {
  const parts = [part(last), part(first)].filter(Boolean);
  return ["Personalfragebogen", ...parts].join("_") + ".pdf";
}
