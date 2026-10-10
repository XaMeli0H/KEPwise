// Сторож: каждый экран ожидания помечен `data-kw-loading` (10.10).
//
// По этой пометке сторож зависаний (components/layout/loading-watchdog.tsx)
// видит, что экран ждёт данных, а замер перехода — что экран готов. Экран
// ожидания без пометки сторож молча пропустит: зависнет — и человек снова будет
// тапать соседний раздел или перезагружать приложение, а журнал покажет «быстро».
//
// Проверяем два входа ожидания: файлы loading.tsx и fallback у <Suspense>.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { LOADING_ATTR } from "@/lib/activity/stuck-watch";

const SRC = join(process.cwd(), "src");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.tsx$/.test(p) && !/\.test\.tsx$/.test(p)) out.push(p);
  }
  return out;
}

const files = walk(SRC);
const source = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));

/**
 * Файл, где объявлен компонент (function Name / const Name =): сначала тот же
 * файл — одноимённые заглушки живут в разных страницах (BoardSkeleton).
 */
function definitionOf(name: string, from: string): string | null {
  const re = new RegExp(`(?:function\\s+${name}\\s*\\(|const\\s+${name}\\s*=)`);
  if (re.test(source.get(from)!)) return from;
  for (const [f, s] of source) if (re.test(s)) return f;
  return null;
}

/** Тело компонента: от объявления до следующего объявления верхнего уровня. */
function bodyOf(file: string, name: string): string {
  const s = source.get(file)!;
  const start = s.search(new RegExp(`(?:function\\s+${name}\\s*\\(|const\\s+${name}\\s*=)`));
  const rest = s.slice(start + 1);
  const next = rest.search(/\n(?:export\s+)?(?:async\s+)?(?:function|const)\s/);
  return next < 0 ? rest : rest.slice(0, next);
}

const marked = (name: string, from: string): boolean => {
  const f = definitionOf(name, from);
  return Boolean(f && bodyOf(f, name).includes(LOADING_ATTR));
};

describe("экраны ожидания помечены data-kw-loading", () => {
  it("каждый loading.tsx", () => {
    const loadingFiles = files.filter((f) => f.endsWith("/loading.tsx"));
    expect(loadingFiles.length).toBeGreaterThan(0);
    const bad = loadingFiles.filter((f) => {
      const s = source.get(f)!;
      if (s.includes(LOADING_ATTR)) return false;
      const used = [...s.matchAll(/<([A-Z][A-Za-z0-9]*)/g)].map((m) => m[1]);
      return !used.some((n) => marked(n, f));
    });
    expect(bad.map((f) => relative(process.cwd(), f)), "Экран ожидания без data-kw-loading: сторож зависаний его не увидит").toEqual([]);
  });

  it("каждый fallback у <Suspense>", () => {
    const bad: string[] = [];
    for (const [f, s] of source) {
      for (const m of s.matchAll(/fallback=\{<([A-Z][A-Za-z0-9]*)/g)) {
        if (!marked(m[1], f)) bad.push(`${relative(process.cwd(), f)}: ${m[1]}`);
      }
    }
    expect(bad, "Заглушка <Suspense> без data-kw-loading: сторож зависаний её не увидит").toEqual([]);
  });
});
