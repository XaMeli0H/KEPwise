// Сторож заметки «Что нового».
//
// Плашку легко забыть: код выкатывается, а человек видит прошлый релиз и решает,
// что ничего не поменялось. Так уже вышло 9 сентября — вечерний релиз показывал
// утреннюю заметку. Напоминалку в голове заменяем проверкой: версия заметки
// обязана совпадать с верхней записью CHANGELOG.md.
//
// Отсюда и порядок работы: описал релиз в журнале — обнови заметку, иначе
// `npm run test:run` (а значит и /ship) не пройдёт.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES, messages } from "./i18n/messages";
import { WHATS_NEW_ITEMS, WHATS_NEW_VERSION, shouldShowWhatsNew } from "./whats-new";

const ROOT = join(import.meta.dirname, "..", "..");

/** Верхняя запись журнала: «## v0.29.0 — заголовок (дата)». */
function latestChangelogVersion(): string {
  const text = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
  const match = text.match(/^## v(\d+\.\d+\.\d+)/m);
  if (!match) throw new Error("В CHANGELOG.md не найдено ни одной записи «## vX.Y.Z»");
  return match[1];
}

describe("заметка «Что нового»", () => {
  it("версия совпадает с последним релизом в CHANGELOG", () => {
    const latest = latestChangelogVersion();
    expect(
      WHATS_NEW_VERSION,
      `Заметка отстала от журнала: в CHANGELOG.md верхняя запись v${latest}, ` +
        `а WHATS_NEW_VERSION = "${WHATS_NEW_VERSION}".\n` +
        "Выпускаешь релиз — перепиши тексты whatsNew1…N во всех 6 локалях и подними версию.",
    ).toBe(latest);
  });

  it("каждый пункт заметки есть во всех 6 локалях", () => {
    const missing: string[] = [];
    for (const locale of LOCALES) {
      for (const key of [...WHATS_NEW_ITEMS, "whatsNewTitle"]) {
        const text = (messages[locale] as Record<string, string>)[key];
        if (!text?.trim()) missing.push(`${locale}: ${key}`);
      }
    }
    expect(missing, `нет текста пункта:\n${missing.join("\n")}`).toEqual([]);
  });

  it("лишних ключей whatsNewN не остаётся", () => {
    // Пунктов стало меньше — старые ключи легко забыть в словаре, и они висят
    // мёртвым грузом во всех шести локалях.
    const listed = new Set<string>(WHATS_NEW_ITEMS);
    const orphans = Object.keys(messages.de)
      .filter((key) => /^whatsNew\d+$/.test(key))
      .filter((key) => !listed.has(key));
    expect(orphans, `убери из messages.ts (все 6 локалей): ${orphans.join(", ")}`).toEqual([]);
  });

  it("пунктов немного — это заметка, а не журнал", () => {
    expect(WHATS_NEW_ITEMS.length).toBeGreaterThan(0);
    expect(WHATS_NEW_ITEMS.length).toBeLessThanOrEqual(8);
  });

  it("показывается один раз: закрыл — больше не видно", () => {
    expect(shouldShowWhatsNew(null)).toBe(true);
    expect(shouldShowWhatsNew("")).toBe(true);
    expect(shouldShowWhatsNew("0.27.0")).toBe(true);
    expect(shouldShowWhatsNew(WHATS_NEW_VERSION)).toBe(false);
  });
});
