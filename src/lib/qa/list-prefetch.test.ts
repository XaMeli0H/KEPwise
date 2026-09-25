// Сторож против лавины предзагрузок в списках.
//
// `<Link>` по умолчанию предзагружает страницу, как только ссылка попадает на
// экран, — по два запроса к серверу на ссылку. В списке это умножается на число
// строк: замер 24.09 на локальной прод-сборке — открыть и пролистать сотрудников
// дало 69 запросов к серверу (65 из них предзагрузка), автопарк — 106 (97). При
// десяти людях онлайн это тысячи запросов, а пользы почти нет: у карточек нет
// своего `loading.tsx`, и для динамической страницы Next предзагружает только
// каркас до ближайшего `loading.tsx` — раздела, в котором человек уже находится.
//
// Правило: ссылка на страницу сущности, нарисованная внутри `.map(`, указывает
// `prefetch` явно. `prefetch={false}` — строка списка (их много, открывают
// одну). `prefetch="auto"` — осознанно оставленная предзагрузка: вкладки,
// стрелки года, где ссылок две-три и переход должен быть мгновенным.
//
// В `src/components` правило строже: `prefetch` указывается у КАЖДОЙ ссылки на
// конкретную запись. Компонент не знает, вставят его в список или нет, а `.map(`
// стоит в другом файле, где его не видно: так автопарк после первой правки
// по-прежнему давал 97 предзагрузок — строку рисует `vehicle-card.tsx`. Меню
// действий туда же: открытое меню предзагружало карточку по разу на пункт.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src/app", "src/components"];

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsxFiles(p));
    else if (p.endsWith(".tsx") && !p.endsWith(".test.tsx")) out.push(p);
  }
  return out;
}

/** Позиция `pos` лежит внутри ещё не закрытых скобок какого-нибудь `.map(`. */
function insideMap(src: string, pos: number): boolean {
  for (const m of src.slice(0, pos).matchAll(/\.map\(/g)) {
    let depth = 0;
    for (let i = m.index! + 4; i < pos; i++) {
      const c = src[i];
      if (c === "(") depth++;
      else if (c === ")" && --depth === 0) break;
    }
    if (depth > 0) return true;
  }
  return false;
}

const DECL = /(?:function\s+(\w+)\s*\(|const\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>)/g;

/**
 * Строку списка часто рисует отдельная функция — `function card(e) { … <Link> }`,
 * а в `.map(` передаётся она сама: `rows.map(card)` или `rows.map((e) => card(e))`.
 * Лексически ссылка тогда вне `.map(`, поэтому смотрим ближайшую объявленную выше
 * функцию: если её имя упомянуто внутри какого-нибудь `.map(`, это строка списка.
 */
function renderedByMap(src: string, pos: number): boolean {
  const last = [...src.slice(0, pos).matchAll(DECL)].at(-1);
  if (!last) return false;
  const name = last[1] ?? last[2];
  for (const use of src.matchAll(new RegExp(`\\b${name}\\b`, "g"))) {
    if (use.index! >= last.index! && use.index! < last.index! + last[0].length) continue; // само объявление
    if (insideMap(src, use.index!)) return true;
  }
  return false;
}

function listLinksWithoutPrefetch(): string[] {
  const hits: string[] = [];
  for (const file of ROOTS.flatMap(tsxFiles)) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/<Link\b([\s\S]*?)>/g)) {
      const attrs = m[1];
      const href = attrs.match(/href=\{`([^`]*)`\}/);
      if (!href || !href[1].includes("${")) continue; // только адреса конкретной записи
      if (/\bprefetch\b/.test(attrs)) continue;
      const component = file.startsWith("src/components/");
      if (!component && !insideMap(src, m.index!) && !renderedByMap(src, m.index!)) continue;
      hits.push(`${file}:${src.slice(0, m.index).split("\n").length}  ${href[1].slice(0, 50)}`);
    }
  }
  return hits.sort();
}

describe("ссылки в списках не устраивают лавину предзагрузок", () => {
  it("у каждой ссылки внутри .map( prefetch указан явно", () => {
    const hits = listLinksWithoutPrefetch();
    expect(
      hits,
      `Ссылка в списке предзагружает страницу, как только попадает на экран, — по два ` +
        `запроса на строку, сотни на одно открытие списка.\n` +
        `Строка списка: prefetch={false}. Вкладки и стрелки, где ссылок две-три: prefetch="auto".\n` +
        `Места:\n${hits.join("\n")}`,
    ).toEqual([]);
  });
});
