// Сторож: директива "use server" стоит раньше любого import.
//
// Импорт, вставленный выше директивы (руками или скриптом), не ловится ни tsc,
// ни vitest — только прод-сборка через несколько минут: «The "use server"
// directive must be at the top of the file». Комментарии перед директивой
// допустимы, код — нет.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

describe('директива "use server" стоит первой', () => {
  it("ни в одном файле перед ней нет кода", () => {
    const bad: string[] = [];
    for (const file of walk("src")) {
      const src = readFileSync(file, "utf8");
      const at = src.search(/^["']use server["'];?[ \t]*$/m); // без отступа: инлайн-экшены внутри функций — не файловая директива
      if (at < 0) continue;
      const before = src.slice(0, at).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "").trim();
      if (before) bad.push(file.replace(/^.*?src\//, "src/"));
    }
    expect(bad, 'Перед "use server" есть код — сборка упадёт. Перенеси директиву на первую строку.').toEqual([]);
  });
});
