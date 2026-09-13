// scripts/i18n-add.mjs — add one i18n key to ALL 6 locale blocks at once.
// Usage:
//   npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"
// Values are positional in locale order: de, ru, ro, en, tr, pl.
// The key is inserted as the first entry of each locale block; run `npm run
// test:run` after to confirm parity. Re-running with an existing key is rejected.
import { readFileSync, writeFileSync } from "node:fs";

const path = "src/lib/i18n/messages.ts";
const [key, ...vals] = process.argv.slice(2);
const LOCALES = ["de", "ru", "ro", "en", "tr", "pl"];

if (!key || vals.length !== 6) {
  console.error('Usage: npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"');
  process.exit(1);
}

// Ключ попадает в RegExp и в код messages.ts — допускаем только идентификатор.
if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
  console.error(`Invalid key "${key}" — must be a plain identifier (letters, digits, _).`);
  process.exit(1);
}

let s = readFileSync(path, "utf8");
if (new RegExp(`\\n\\s+${key}:\\s`).test(s)) {
  console.error(`Key "${key}" already exists — aborting.`);
  process.exit(1);
}

LOCALES.forEach((loc, i) => {
  const anchor = new RegExp(`(\\n  ${loc}: \\{\\n)`);
  if (!anchor.test(s)) throw new Error(`Locale block not found: ${loc}`);
  // Функция вместо строки-шаблона: в значении могут быть «$'», «$&», «$1» —
  // String.replace трактует их как ссылки на совпадение (13.09: турецкое
  // «10 $'dan» вставило хвост файла в строку).
  const line = `    ${key}: ${JSON.stringify(vals[i])},\n`;
  s = s.replace(anchor, (_m, g1) => `${g1}${line}`);
});

writeFileSync(path, s);
console.log(`Added "${key}" to all 6 locales. Run: npm run test:run`);
