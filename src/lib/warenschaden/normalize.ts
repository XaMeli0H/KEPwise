// Общие помощники нормализации бумаги Auftraggeber: одни и те же даты и суммы приходят
// и из текстового слоя PDF (parse-uhb), и из ответа Vision (warenschaden-photo).

/** DD.MM.YYYY -> YYYY-MM-DD; несуществующая дата — undefined. */
export function isoDate(d: string): string | undefined {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(d.slice(0, 10));
  if (!m) return undefined;
  const [, dd, mm, yyyy] = m;
  const day = Number(dd);
  const month = Number(mm);
  const year = Number(yyyy);
  const t = new Date(Date.UTC(year, month - 1, day));
  if (t.getUTCFullYear() !== year || t.getUTCMonth() !== month - 1 || t.getUTCDate() !== day) return undefined;
  return `${yyyy}-${mm}-${dd}`;
}

/** Немецкая запись суммы «1.234,50» -> 1234.5. */
export const money = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));

/** Дата как её напечатала бумага («4.9.2026», «04.09.2026») или ISO — в ISO; прочее — undefined. */
export function paperDate(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(s);
  if (de) return isoDate(`${de[1].padStart(2, "0")}.${de[2].padStart(2, "0")}.${de[3]}`);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return iso ? isoDate(`${iso[3]}.${iso[2]}.${iso[1]}`) : undefined;
}

/** Сумма числом или немецкой строкой; отрицательная, бесконечная или абсурдная — undefined. */
export function paperAmount(v: unknown): number | undefined {
  const n =
    typeof v === "number" ? v : typeof v === "string" && /^\d+(?:\.\d{3})*(?:,\d{1,2})?$/.test(v.trim()) ? money(v.trim()) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return undefined;
  return Math.round(n * 100) / 100;
}
