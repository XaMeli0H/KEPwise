// Сторож: перенос срока огнетушителя — не обход (237, связанные фирмы, решение J).
//
// При передаче машины из связанной фирмы срок огнетушителя переезжает строкой
// `vehicle_inspections` с `origin = 'transfer'`. Миграция говорит приложению: график
// обходов, «последний обход», лента машины и досье такую строку пропускают, а срок
// огнетушителя читается и из неё. Новый экран, который читает обходы и забыл про
// `origin`, покажет у получателя «обход 01.09» — день, когда машину осматривала
// прежняя фирма, — и график обходов поедет. Тест не видит, что делает код со строками;
// он требует, чтобы каждый файл, читающий обходы, либо назвал `origin`, либо стоял в
// списке ниже с причиной.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Файлы, которым перенос НУЖЕН или безразличен, — с причиной. */
const ALLOWED: Record<string, string> = {
  // Срок огнетушителя — читается из всех строк, и из перенесённой тоже.
  "src/lib/inspection/extinguisher-query.ts": "только срок огнетушителя",
  "src/lib/inspection/fx-reminders-server.ts": "только срок огнетушителя (крон push)",
  // Запись: вставка обхода и аннулирование по id строки, видной в списке обходов.
  "src/lib/actions/inspection.ts": "вставка и аннулирование, не чтение графика",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

describe("обходы: перенос срока огнетушителя (origin = 'transfer') не считается обходом", () => {
  it("каждый файл, читающий vehicle_inspections, называет origin или стоит в списке", () => {
    const bad: string[] = [];
    for (const file of walk("src")) {
      const src = readFileSync(file, "utf8");
      if (!src.includes('from("vehicle_inspections")')) continue;
      const rel = file.replace(/^.*?src\//, "src/");
      if (rel.startsWith("src/lib/demo/")) continue;
      if (ALLOWED[rel]) continue;
      if (!/\borigin\b/.test(src)) bad.push(rel);
    }
    expect(
      bad,
      "Файл читает обходы и не знает про origin = 'transfer' (перенос срока огнетушителя при передаче из связанной фирмы, 237). " +
        "Отфильтруй строки (isInspectionRound из lib/inspection/calc или .eq(\"origin\", \"inspection\")) " +
        "или впиши файл в ALLOWED с причиной.",
    ).toEqual([]);
  });

  it("список исключений не протух: каждый файл из него существует и читает обходы", () => {
    for (const rel of Object.keys(ALLOWED)) {
      expect(readFileSync(rel, "utf8")).toContain('from("vehicle_inspections")');
    }
  });
});
