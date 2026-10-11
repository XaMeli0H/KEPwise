// Сторож: заголовок страницы приложения — класс `.page-title` (спек Liquid Glass, Р5).
//
// На телефоне он крупный, как в iOS (34 px), на ПК — прежний text-xl. Новая
// страница со старым `text-xl font-semibold` на h1 молча выпала бы из стиля:
// маленький заголовок среди крупных. Исключения — заголовки, которые сознательно
// обрезаются (`truncate`, имя в карточке) или стоят строкой с кнопками (`flex`):
// 34 px там не помещаются.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const APP = join(process.cwd(), "src", "app", "(app)");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith(".tsx") && !p.endsWith(".test.tsx")) out.push(p);
  }
  return out;
}

describe("заголовок страницы — .page-title", () => {
  it("нет h1 со старым text-xl font-semibold (кроме обрезки и строки с кнопками)", () => {
    const bad: string[] = [];
    let titled = 0;
    for (const f of walk(APP)) {
      for (const m of readFileSync(f, "utf8").matchAll(/<h1 className="([^"]*)"/g)) {
        const cls = m[1];
        if (cls.includes("page-title")) titled++;
        if (cls.includes("text-xl font-semibold") && !/\b(truncate|flex)\b/.test(cls)) {
          bad.push(`${relative(process.cwd(), f)}: ${cls}`);
        }
      }
    }
    expect(titled, "заголовков .page-title должно быть много — сторож смотрит не туда?").toBeGreaterThan(50);
    expect(bad, "Заголовок страницы — className=\"page-title\" (крупный на телефоне, globals.css)").toEqual([]);
  });

  it("правило .page-title — в слое components (утилита на заголовке перебивает)", () => {
    const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");
    const layer = css.slice(css.indexOf("@layer components {"));
    expect(layer.indexOf(".page-title")).toBeGreaterThan(0);
    expect(css).not.toMatch(/main h1\s*\{/);
  });
});
