// src/lib/i18n/date-text.ts — дата как текст «ДД.ММ.ГГГГ» для своего поля даты.
//
// Стандартное поле `<input type="date">` подпись-подсказку и формат берёт из языка
// БРАУЗЕРА, а не страницы: в немецком интерфейсе русский Chrome пишет «дд.мм.гггг».
// Поэтому человек набирает текст, а наружу (в форму и в onChange) уходит та же
// ISO-строка «ГГГГ-ММ-ДД», что и раньше, — серверу и разбору ничего не меняем.

/** ISO «ГГГГ-ММ-ДД» → «ДД.ММ.ГГГГ»; не дата — пустая строка. */
export function isoToDateText(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  return m ? `${m[3]}.${m[2]}.${m[1]}` : "";
}

/**
 * Набранный текст → ISO. Пусто — `""`; настоящая календарная дата — ISO; всё остальное
 * (недописано, 31.02.) — `null`. Принимает и вставленную ISO-строку, и «1.2.2026».
 */
export function dateTextToIso(text: string): string | null {
  const s = text.trim();
  if (s === "") return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const dmy = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
  if (!iso && !dmy) return null;
  const [y, m, d] = iso ? [+iso[1], +iso[2], +iso[3]] : [+dmy![3], +dmy![2], +dmy![1]];
  const date = new Date(Date.UTC(y, m - 1, d));
  // Год до 1000 — человек ещё набирает («0202»), а Date.UTC сдвинул бы 0–99 в 1900-е.
  if (y < 1000 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Маска набора: одни цифры сами раскладываются в «ДД.ММ.ГГГГ»; точку в конце не
 * ставим, иначе её не стереть. Свои точки («1.2.2026») и вставленную ISO не трогаем.
 */
export function maskDateText(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isoToDateText(s);
  const clean = s.replace(/[^\d.]/g, "");
  // Точки расставлены по-человечески («1.2.2026», «05.10») — оставляем; часть переросла
  // свою длину («05.102» — набор продолжается) — раскладываем цифры заново.
  const parts = clean.split(".");
  if (parts.length > 1 && parts.length <= 3 && parts[0].length <= 2 && (parts[1] ?? "").length <= 2 && (parts[2] ?? "").length <= 4) return clean;
  const d = clean.replace(/\./g, "").slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join(".");
}
