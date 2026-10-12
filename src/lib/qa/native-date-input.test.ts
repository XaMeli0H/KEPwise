// Сторож против видимого браузерного поля даты (12.10).
//
// `<input type="date">` (и `datetime-local`, `month`) подсказку и формат берёт из языка
// БРАУЗЕРА, а не KEPwise: в немецком интерфейсе у человека с русским Chrome в поле
// стояло «дд.мм.гггг». Тему поднимали несколько раз и не решали, потому что в словаре
// этой строки нет — её рисует браузер. Видимое поле даты — только `DateField`
// (`<Input type="date">` ведёт туда же), дата со временем — `DateTimeField`
// (`<Input type="datetime-local">`), месяц — `MonthField`. Голый input допустим лишь
// невидимым (`hidden`, `sr-only`, `opacity-0`) — под своей кнопкой.

import { describe, expect, it } from "vitest";
import ts from "typescript";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const ALLOWED = new Set(["components/ui/date-field.tsx", "components/ui/date-time-field.tsx"]);
const TYPES = new Set(['"date"', '"datetime-local"', '"month"']);

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) tsxFiles(p, out);
    else if (name.endsWith(".tsx") && !name.includes(".test.")) out.push(p);
  }
  return out;
}

function visibleDateInputs(file: string): number[] {
  const src = readFileSync(file, "utf8");
  if (!/type="(date|datetime-local|month)"/.test(src)) return [];
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
      const tag = n.tagName.getText();
      const attrs = n.attributes.properties.filter(ts.isJsxAttribute);
      const attr = (k: string) => attrs.find((a) => a.name.getText() === k);
      const type = attr("type")?.initializer?.getText() ?? "";
      // `<Input type="month">` тоже голый: общий Input переводит на свои поля только дату и дату-время.
      const native = tag === "input" ? TYPES.has(type) : tag === "Input" && type === '"month"';
      if (native) {
        const cls = attr("className")?.initializer?.getText() ?? "";
        const hidden = Boolean(attr("hidden")) || /\bhidden\b|\bsr-only\b|\bopacity-0\b/.test(cls);
        if (!hidden) lines.push(sf.getLineAndCharacterOfPosition(n.getStart()).line + 1);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return lines;
}

describe("видимое поле даты — только DateField / DateTimeField / MonthField", () => {
  it("нет голого <input type=\"date\"> на виду", () => {
    const hits = [...tsxFiles(path.join(ROOT, "app")), ...tsxFiles(path.join(ROOT, "components"))]
      .map((f) => path.relative(ROOT, f))
      .filter((rel) => !ALLOWED.has(rel))
      .flatMap((rel) => visibleDateInputs(path.join(ROOT, rel)).map((line) => `src/${rel}:${line}`));
    expect(
      hits,
      `Браузер подпишет это поле на языке своих настроек («дд.мм.гггг»), а не KEPwise. Замени на <DateField> из @/components/ui/date-field (месяц — <MonthField>):\n${hits.join("\n")}`,
    ).toEqual([]);
  });
});
