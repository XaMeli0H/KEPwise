// Сторож «чужой азбуки» (09.10): в немецком (и любом нерусском) словаре не бывает
// кириллицы. Так в немецкую форму Wartungsplan доехали «с» и «по» в выборе годов —
// русские предлоги, вставленные при переводе. Глазами это ловит только тот, у кого
// интерфейс на немецком; машине достаточно одной регулярки.
import { describe, expect, it } from "vitest";
import { LOCALES, messages } from "./messages";

const CYRILLIC = /[Ѐ-ӿ]/;

describe("чужая азбука в словаре", () => {
  for (const locale of LOCALES.filter((l) => l !== "ru")) {
    it(`${locale}: ни одной строки с кириллицей`, () => {
      const hits = Object.entries(messages[locale])
        .filter(([, value]) => CYRILLIC.test(value))
        .map(([key, value]) => `${key}: ${value}`);
      expect(hits, `Кириллица в локали «${locale}» — видимо, русский текст при переводе:\n${hits.join("\n")}`).toEqual([]);
    });
  }
});
