import { describe, expect, it } from "vitest";
import {
  emojiOnlyCount,
  firstEmoji,
  graphemeCount,
  isReactionEmoji,
  summarizeReactions,
  truncateGraphemes,
  QUICK_REACTIONS,
} from "./emoji";

const FAMILY = "👨‍👩‍👧";
const THUMB_TONE = "👍🏽";
const FLAG = "🇩🇪";
const KEYCAP = "1️⃣";
const HEART = "❤️";

describe("графемы, а не кодовые точки", () => {
  it("семья, тон кожи, флаг, клавиша, сердце — по одной графеме", () => {
    for (const e of [FAMILY, THUMB_TONE, FLAG, KEYCAP, HEART]) expect(graphemeCount(e)).toBe(1);
    expect(graphemeCount(`Hi ${FAMILY}${FLAG}`)).toBe(5);
  });
  it("обрезка (превью push, 40 знаков) не режет внутри эмодзи", () => {
    const text = "a".repeat(39) + FAMILY + "tail";
    const cut = truncateGraphemes(text, 40);
    expect(cut).toBe("a".repeat(39) + FAMILY + "…");
    const cut2 = truncateGraphemes(FLAG.repeat(50), 40);
    expect(cut2.endsWith(FLAG + "…")).toBe(true);
    expect(Array.from(cut2.replace("…", "")).length % 2).toBe(0); // флаги целые — пары региональных букв
    expect(truncateGraphemes("kurz", 40)).toBe("kurz");
  });
  it("текст с эмодзи не меняется при круге «набрал → сохранил → прочитал» (без нормализации)", () => {
    const body = `Termin ${KEYCAP} ok ${THUMB_TONE} ${FAMILY} ${FLAG} ${HEART}`;
    const roundTrip = JSON.parse(JSON.stringify({ body })).body as string;
    expect(roundTrip).toBe(body);
    expect(roundTrip.normalize("NFC")).toBe(body); // и NFC их не трогает
  });
});

describe("только эмодзи — крупно", () => {
  it("1–3 эмодзи (пробелы не в счёт)", () => {
    expect(emojiOnlyCount(THUMB_TONE)).toBe(1);
    expect(emojiOnlyCount(`${FAMILY} ${FLAG}`)).toBe(2);
    expect(emojiOnlyCount(`${KEYCAP}${HEART}🔥`)).toBe(3);
  });
  it("больше трёх, текст или цифры — обычный пузырь", () => {
    expect(emojiOnlyCount("🔥🔥🔥🔥")).toBe(0);
    expect(emojiOnlyCount("ok 👍")).toBe(0);
    expect(emojiOnlyCount("1")).toBe(0);
    expect(emojiOnlyCount("")).toBe(0);
    expect(emojiOnlyCount(null)).toBe(0);
  });
});

describe("реакции", () => {
  it("быстрый набор — эмодзи, по одной графеме", () => {
    expect(QUICK_REACTIONS.every(isReactionEmoji)).toBe(true);
  });
  it("реакция — ровно одна эмодзи", () => {
    expect(isReactionEmoji(FAMILY)).toBe(true);
    expect(isReactionEmoji(FLAG)).toBe(true);
    expect(isReactionEmoji("👍👍")).toBe(false);
    expect(isReactionEmoji("a")).toBe(false);
    expect(isReactionEmoji("")).toBe(false);
    expect(isReactionEmoji(42)).toBe(false);
  });
  it("из набранного на клавиатуре берём первую эмодзи", () => {
    expect(firstEmoji(`x${THUMB_TONE}y`)).toBe(THUMB_TONE);
    expect(firstEmoji("abc")).toBeNull();
  });
  it("сводка: число и моя", () => {
    const s = summarizeReactions(
      [
        { emoji: "👍", user_id: "a", created_at: "1" },
        { emoji: "🔥", user_id: "b", created_at: "2" },
        { emoji: "👍", user_id: "me", created_at: "3" },
      ],
      "me",
    );
    expect(s).toEqual([
      { emoji: "👍", count: 2, mine: true },
      { emoji: "🔥", count: 1, mine: false },
    ]);
  });
});
