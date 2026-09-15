import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { messages } from "./messages";

/**
 * `t()` принимает любую строку и на неизвестный ключ возвращает сам ключ. Значит
 * опечатка не падает ни в типах, ни в рантайме — пользователь просто видит
 * «importNoRights» вместо текста. Этот сторож ищет все литеральные ключи в коде
 * и сверяет со словарём.
 *
 * Динамические ключи (`t(locale, KEY_MAP[x])`) сюда не попадают — их проверяют
 * колокейт-тесты соответствующих словарей (например job-roles.test.ts).
 */
const CALLS = [
  // t(<локаль>, "ключ") и tFormat(<локаль>, "ключ") — серверная форма.
  /\b(?:t|tFormat)\(\s*(?:"[a-z]{2}"|[A-Za-z_$][\w$.?!]*)\s*,\s*"([A-Za-z_$][\w$]*)"/g,
  // t("ключ") и tFormat("ключ", {...}) — клиентская форма из useI18n.
  /\b(?:t|tFormat)\(\s*"([A-Za-z_$][\w$]*)"\s*[),]/g,
];

/** Первый аргумент серверной формы — код локали, а не ключ. */
const LOCALE_CODES = new Set(["de", "ru", "ro", "en", "tr", "pl"]);

/**
 * Файлы берём обходом папки, а НЕ из индекса git. Индекс не видит
 * файлов, которые ещё не добавлены: 14.09 весь релиз v0.38.0 лежал новыми
 * файлами, и подтверждение удаления пункта регламента показывало человеку
 * «deleteConfirm» при зелёном сторожe (qa/lessons.md, 14.09).
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

function sourceFiles(): string[] {
  return walk("src");
}

describe("ключи перевода, названные в коде", () => {
  it("все существуют в словаре", () => {
    const known = new Set(Object.keys(messages.de));
    const missing: string[] = [];
    for (const file of sourceFiles()) {
      const src = readFileSync(file, "utf8");
      for (const re of CALLS) {
        for (const m of src.matchAll(re)) {
          if (LOCALE_CODES.has(m[1])) continue;
          if (!known.has(m[1])) missing.push(`${file}: ${m[1]}`);
        }
      }
    }
    expect(missing, `ключей нет в messages.ts:\n${missing.join("\n")}`).toEqual([]);
  });

  it("сторож действительно что-то находит, а не молчит вхолостую", () => {
    // Без этой проверки сломанный регексп сделал бы тест вечно зелёным.
    const known = new Set(Object.keys(messages.de));
    let found = 0;
    for (const file of sourceFiles()) {
      const src = readFileSync(file, "utf8");
      for (const re of CALLS) {
        found += [...src.matchAll(re)].filter((m) => !LOCALE_CODES.has(m[1])).length;
      }
    }
    expect(found).toBeGreaterThan(200);
    expect(known.size).toBeGreaterThan(500);
  });

  it("ни один сторож не собирает файлы через индекс git", () => {
    // Сторож, читающий индекс, молчит ровно в тот день, когда нужен: пока
    // новые файлы релиза не добавлены. Шаблон собран из частей, чтобы этот
    // файл не находил сам себя.
    const pattern = ["git", "ls-files"].join(" ");
    const offenders = walkTests("src").filter((f) => readFileSync(f, "utf8").includes(pattern));
    expect(offenders, `сторожа читают индекс git:\n${offenders.join("\n")}`).toEqual([]);
  });
});

function walkTests(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walkTests(path, out);
    else if (/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}
