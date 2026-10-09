// Сторож против видимого браузерного поля файла (09.10).
//
// Голый <input type="file"> браузер подписывает сам — на языке своих настроек, а
// не KEPwise: в немецком интерфейсе у человека с русским браузером в форме
// больничного стояло «Выберите файл · Файл не выбран». Словарём это не
// перевести. Видимое поле выбора файла — только `FileField` из
// `src/components/ui/file-field.tsx` (кнопка и подпись из словаря), а голый input
// допустим лишь спрятанным (`hidden`, класс `hidden` / `sr-only`) — за своей
// кнопкой, как у фото и галереи.

import { describe, expect, it } from "vitest";
import ts from "typescript";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const ALLOWED = new Set(["components/ui/file-field.tsx"]);

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) tsxFiles(p, out);
    else if (name.endsWith(".tsx") && !name.includes(".test.")) out.push(p);
  }
  return out;
}

function visibleFileInputs(file: string): number[] {
  const src = readFileSync(file, "utf8");
  if (!src.includes('type="file"')) return [];
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText() === "input") {
      const attrs = n.attributes.properties.filter(ts.isJsxAttribute);
      const attr = (k: string) => attrs.find((a) => a.name.getText() === k);
      if (attr("type")?.initializer?.getText() === '"file"') {
        const cls = attr("className")?.initializer?.getText() ?? "";
        const hidden = Boolean(attr("hidden")) || /\bhidden\b|\bsr-only\b/.test(cls);
        if (!hidden) lines.push(sf.getLineAndCharacterOfPosition(n.getStart()).line + 1);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return lines;
}

describe("видимое поле выбора файла — только FileField", () => {
  it("нет голого <input type=\"file\"> на виду", () => {
    const hits = [...tsxFiles(path.join(ROOT, "app")), ...tsxFiles(path.join(ROOT, "components"))]
      .map((f) => path.relative(ROOT, f))
      .filter((rel) => !ALLOWED.has(rel))
      .flatMap((rel) => visibleFileInputs(path.join(ROOT, rel)).map((line) => `src/${rel}:${line}`));
    expect(
      hits,
      `Браузер подпишет это поле на языке своих настроек («Выберите файл»), а не KEPwise. Замени на <FileField> из @/components/ui/file-field:\n${hits.join("\n")}`,
    ).toEqual([]);
  });
});
