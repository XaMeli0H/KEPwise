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
  // Релиз, незаметный клиенту, может выйти без новой плашки — тогда запись
  // журнала начинается с пометки «Без заметки «Что нового»» (решение владельца
  // 13.09), и сторож смотрит на предыдущую запись.
  const sections = text.split(/^(?=## v\d+\.\d+\.\d+)/m).filter((s) => s.startsWith("## v"));
  for (const section of sections) {
    const match = section.match(/^## v(\d+\.\d+\.\d+)/);
    if (!match) continue;
    if (/Без заметки «Что нового»/.test(section.split("\n").slice(0, 4).join("\n"))) continue;
    return match[1];
  }
  throw new Error("В CHANGELOG.md не найдено ни одной записи «## vX.Y.Z»");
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
    // Потолок поднят с 8 до 12 решением владельца к v0.41.0: «в что нового мы
    // всё детально описываем». Релиз вышел тройной (топливо, «ДТП и штрафы»,
    // инструктажи), и восьми строк на него не хватало — человек узнавал о
    // половине работы только из журнала, который он не читает. Потолок всё же
    // остаётся: заметка — то, что читают за минуту перед работой, а не
    // CHANGELOG.
    expect(WHATS_NEW_ITEMS.length).toBeGreaterThan(0);
    expect(WHATS_NEW_ITEMS.length).toBeLessThanOrEqual(12);
  });

  it("показывается один раз: закрыл — больше не видно", () => {
    expect(shouldShowWhatsNew(null)).toBe(true);
    expect(shouldShowWhatsNew("")).toBe(true);
    expect(shouldShowWhatsNew("0.27.0")).toBe(true);
    expect(shouldShowWhatsNew(WHATS_NEW_VERSION)).toBe(false);
  });
});
