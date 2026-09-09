import { describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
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

function sourceFiles(): string[] {
  return execSync('git ls-files "src/**/*.ts" "src/**/*.tsx"', { encoding: "utf8" })
    .split("\n")
    .filter((f) => f && !f.endsWith(".test.ts") && !f.endsWith(".test.tsx"));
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
});
