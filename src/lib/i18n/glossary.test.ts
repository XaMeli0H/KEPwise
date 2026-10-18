import { describe, expect, it } from "vitest";
import { GLOSSARY_ANCHORS, GLOSSARY_BANNED, GLOSSARY_UNTRANSLATED } from "./glossary";
import { LOCALES, messages } from "./messages";

/**
 * Сторож отраслевых терминов. Немецкий — якорь рынка: если процесс называется
 * Abfahrtkontrolle, он должен так и называться, иначе водитель его не узнает.
 *
 * Тест не про грамматику и не про полноту перевода — только про термины, о
 * которые спотыкается человек из отрасли.
 */
describe("отраслевые термины в немецком", () => {
  it.each(GLOSSARY_ANCHORS.map((a) => [a.key, a] as const))(
    "%s содержит отраслевой термин",
    (key, anchor) => {
      const value = messages.de[key];
      expect(value, `ключа ${key} нет в словаре`).toBeTruthy();
      expect(
        value.toLowerCase().includes(anchor.de.toLowerCase()),
        `${key}: ожидался термин «${anchor.de}», стоит «${value}». ${anchor.why}`,
      ).toBe(true);
    },
  );

  it("не содержит слов, по которым процесс не узнают", () => {
    const found: string[] = [];
    for (const banned of GLOSSARY_BANNED) {
      // Границы слова: «Rundgang» не должен ловиться внутри других слов.
      // Регистр учитываем там, где запрещена именно заглавная форма (`Ihre` —
      // вежливое «ваше», `ihre` — «их»): иначе сторож валит честные фразы.
      const re = new RegExp(`(^|[^\\p{L}])${banned.word}([^\\p{L}]|$)`, banned.exactCase ? "u" : "iu");
      for (const [key, value] of Object.entries(messages.de)) {
        if (re.test(value)) {
          found.push(`${key}: «${banned.word}» → «${banned.instead}». ${banned.why}`);
        }
      }
    }
    expect(found, `запрещённые слова в немецком словаре:\n${found.join("\n")}`).toEqual([]);
  });

  it("глоссарий не пустой — иначе сторож охраняет пустоту", () => {
    expect(GLOSSARY_ANCHORS.length + GLOSSARY_BANNED.length).toBeGreaterThan(0);
  });
});

describe("термины, которые не переводятся", () => {
  it.each(GLOSSARY_UNTRANSLATED.flatMap((u) => u.keys.map((k) => [k, u] as const)))(
    "%s: термин стоит во всех локалях",
    (key, u) => {
      for (const l of LOCALES) {
        const value = messages[l][key];
        expect(value, `ключа ${key} нет в локали ${l}`).toBeTruthy();
        expect(value.includes(u.term), `${l}.${key}: ожидался непереведённый «${u.term}», стоит «${value}». ${u.why}`).toBe(true);
      }
    },
  );
});
