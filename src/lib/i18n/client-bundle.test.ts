// Сторож: словарь всех шести языков не должен попадать в браузер.
//
// messages.ts — это ~1 МБ строк на шесть языков. Клиентский компонент берёт
// перевод из контекста (`useI18n()` в context.tsx): туда оболочка кладёт
// словарь ОДНОГО языка. Но стоит клиентскому модулю импортировать из
// messages.ts хоть одно значение — `t`, `tFormat`, даже константу `LOCALES`, —
// сборщик кладёт в браузер весь файл. Замер 25.09 на прод-сборке: автопарк,
// планирование и туры грузили лишние 330 КБ сжатого JavaScript (1 МБ после
// распаковки) — на телефоне это секунды разбора и подёргивания при первом
// касании. Правило было записано в context.tsx, но его ничто не проверяло, и
// десять компонентов нарушили его молча.
//
// Проверяем весь граф: от каждого файла с "use client" по его импортам, в том
// числе через обычные модули src/lib. Модули с "use server" не проходим — их
// функции уходят в браузер ссылкой, а не кодом. `import type` стирается при
// сборке и не считается.
//
// Что брать вместо: перевод — `useI18n()` (`t`, `tf`), список языков —
// `@/lib/i18n/locales`, подстановка параметров — `@/lib/i18n/interpolate`.

import { describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

// Таймаут файла — 20 с вместо 5: сторож обходит граф импортов всех клиентских модулей,
// и под нагрузкой полного прогона (850+ файлов параллельно) уходил за 5 с (5,8 с, 18.10),
// хотя один проходит за секунду. Глобальный конфиг не трогаем — медленный только этот файл.
vi.setConfig({ testTimeout: 20_000 });

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const SRC = join(ROOT, "src");
const DICTIONARY = join(SRC, "lib", "i18n", "messages.ts");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(p) && !/\.test\.tsx?$/.test(p)) out.push(p);
  }
  return out;
}

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return null; // пакет из node_modules
  for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(cand) && statSync(cand).isFile()) return cand;
  }
  return null;
}

/** Импорты-значения модуля (без `import type` и `export type`). */
function valueImports(file: string, src: string): string[] {
  const specs: string[] = [];
  const re = /(?:^|\n)\s*(import|export)\s+([\s\S]*?)\s+from\s+["']([^"']+)["']/g;
  for (const m of src.matchAll(re)) {
    const clause = m[2].trim();
    if (clause.startsWith("type ") || clause.startsWith("type{")) continue;
    // `import { type A, type B }` — тоже одни типы
    const braced = clause.match(/^\{([\s\S]*)\}$/);
    if (braced && braced[1].split(",").map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith("type "))) continue;
    const target = resolveImport(file, m[3]);
    if (target) specs.push(target);
  }
  // Побочные импорты `import "x"` и динамические `import("x")`
  for (const m of src.matchAll(/(?:^|\n)\s*import\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
    const target = resolveImport(file, m[1] ?? m[2]);
    if (target) specs.push(target);
  }
  return specs;
}

const isClient = (src: string) => /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(src);
const isServerModule = (src: string) => /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use server["']/.test(src);

function pathsToDictionary(): string[] {
  const cache = new Map<string, string>();
  const read = (f: string) => {
    if (!cache.has(f)) cache.set(f, readFileSync(f, "utf8"));
    return cache.get(f)!;
  };
  const found: string[] = [];
  for (const entry of walk(SRC).filter((f) => isClient(read(f)))) {
    // Обход в ширину с запоминанием пути — чтобы в падении было видно, КАК
    // словарь попал в браузер, а не только откуда начали.
    const prev = new Map<string, string | null>([[entry, null]]);
    const queue = [entry];
    while (queue.length) {
      const cur = queue.shift()!;
      if (cur === DICTIONARY) {
        const chain: string[] = [];
        for (let n: string | null = cur; n; n = prev.get(n) ?? null) chain.unshift(relative(ROOT, n));
        found.push(chain.join(" → "));
        break;
      }
      const src = read(cur);
      if (cur !== entry && isServerModule(src)) continue;
      for (const next of valueImports(cur, src)) {
        if (!prev.has(next)) {
          prev.set(next, cur);
          queue.push(next);
        }
      }
    }
  }
  return found.sort();
}

describe("словарь шести языков не уходит в браузер", () => {
  it("ни один клиентский модуль не достаёт messages.ts ни прямо, ни через другие модули", () => {
    const paths = pathsToDictionary();
    expect(
      paths,
      `Клиентский код тянет в браузер словарь всех шести языков (~1 МБ).\n` +
        `Перевод — useI18n() из @/lib/i18n/context (t, tf), языки — @/lib/i18n/locales, ` +
        `подстановка — @/lib/i18n/interpolate.\nПути:\n${paths.join("\n")}`,
    ).toEqual([]);
  });

  it("сторож видит нарушение, если оно есть", () => {
    // Проверка самого обхода: серверная оболочка на messages.ts ссылается —
    // если бы обход ничего не находил вообще, первый тест проходил бы впустую.
    const layout = join(SRC, "app", "(app)", "layout.tsx");
    expect(valueImports(layout, readFileSync(layout, "utf8"))).toContain(DICTIONARY);
  });
});
