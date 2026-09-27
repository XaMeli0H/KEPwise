// Эмодзи в чате (202, просьба владельца 28.09) — без I/O.
//
// Эмодзи с клавиатуры iPhone и Android бывают из нескольких кодовых точек:
// семья 👨‍👩‍👧 (ZWJ), тон кожи 👍🏽, флаг 🇩🇪 (две региональные буквы),
// цифра-клавиша 1️⃣, селектор варианта ❤️. Поэтому длину текста считаем
// графемами (`Intl.Segmenter`), а режем — только по их границе: половинка
// флага или семьи на экране — «тофу» или чужой символ. Текст сообщения ничем
// не нормализуется: как набрал, так и хранится.

const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

/** Графемы строки (видимые символы). Без Segmenter — по кодовым точкам. */
export function graphemes(text: string): string[] {
  if (!text) return [];
  if (segmenter) return Array.from(segmenter.segment(text), (s) => s.segment);
  return Array.from(text);
}

export function graphemeCount(text: string): number {
  return graphemes(text).length;
}

/** Первые `max` графем; обрезанное — с «…». Никогда не режет внутри эмодзи. */
export function truncateGraphemes(text: string, max: number): string {
  const g = graphemes(text);
  if (g.length <= max) return text;
  return g.slice(0, Math.max(0, max)).join("").trimEnd() + "…";
}

const PICTO = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;
const LETTER_OR_SPACE = /[\p{L}\p{N}\p{P}\s]/u;

/** Одна графема — эмодзи (включая флаги и цифры-клавиши 1️⃣). */
export function isEmojiGrapheme(g: string): boolean {
  if (!g || !PICTO.test(g)) return false;
  // Цифра-клавиша 1️⃣ содержит цифру — это эмодзи; «1» без U+20E3 — нет.
  if (/⃣/u.test(g)) return true;
  return !LETTER_OR_SPACE.test(g.replace(/[‍︎️\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]/gu, "")) || /\p{Regional_Indicator}/u.test(g);
}

/**
 * Сообщение только из эмодзи (1–3 штуки, пробелы между ними не в счёт) — число
 * эмодзи, иначе 0. Такие показываем крупно, без пузыря, как в Телеграме.
 */
export function emojiOnlyCount(text: string | null | undefined, max = 3): number {
  const t = (text ?? "").trim();
  if (!t) return 0;
  const g = graphemes(t).filter((x) => x.trim() !== "");
  if (!g.length || g.length > max) return 0;
  return g.every(isEmojiGrapheme) ? g.length : 0;
}

/** Реакция — ровно одна эмодзи-графема разумной длины. */
export function isReactionEmoji(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const v = value.trim();
  if (!v || v.length > 32) return false;
  const g = graphemes(v);
  return g.length === 1 && isEmojiGrapheme(g[0]);
}

/** Быстрый набор реакций (Телеграм-стиль); «+» открывает клавиатуру эмодзи устройства. */
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏", "👌", "🔥"] as const;

/** Первая эмодзи-графема из набранного на клавиатуре (поле «+»), иначе null. */
export function firstEmoji(input: string): string | null {
  for (const g of graphemes(input)) if (isEmojiGrapheme(g)) return g;
  return null;
}

/** Сводка реакций под сообщением: эмодзи, сколько, есть ли моя. Порядок — первое появление. */
export function summarizeReactions(
  rows: { emoji: string; user_id: string; created_at?: string }[],
  userId: string,
): { emoji: string; count: number; mine: boolean }[] {
  const out = new Map<string, { emoji: string; count: number; mine: boolean }>();
  const sorted = [...rows].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""));
  for (const r of sorted) {
    const cur = out.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false };
    cur.count += 1;
    if (r.user_id === userId) cur.mine = true;
    out.set(r.emoji, cur);
  }
  return [...out.values()];
}
