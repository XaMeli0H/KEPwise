// Сторож против шторки, которая закрывается от выделения текста.
//
// Шаблон «фон с onClick={onClose} + stopPropagation на самой шторке» ловит не только
// тап по фону: `click` приходит общему предку точек нажатия и отпускания. Выделил
// количество в поле и потянул палец за край — клик получал фон, шторка закрывалась
// вместе с набранным (16.10, «Добавить со склада» в ремонте; тот же шаблон стоял в
// двух десятках шторок и окон).
//
// Правило: фон шторки закрывает её через `useBackdropDismiss` из
// `@/lib/hooks/use-backdrop-dismiss` — только нажатие, начатое и законченное на фоне.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx") && !p.endsWith(".test.tsx")) out.push(p);
  }
  return out;
}

/** Фон с полноэкранной подложкой, закрывающий по `onClick`, при шторке со `stopPropagation`. */
function oldPattern(src: string): boolean {
  if (!/e\.stopPropagation\(\)/.test(src)) return false;
  return /className="[^"]*fixed inset-0[^"]*"[^>]*\bonClick=\{/.test(src) || /\bonClick=\{[^}]*\}[^>]*className="[^"]*fixed inset-0/.test(src);
}

describe("фон шторки закрывает только «чистым» тапом", () => {
  it("ни одна шторка не закрывается кликом, пришедшим от выделения текста", () => {
    const offenders = [...walk("src/components"), ...walk("src/app")].filter((f) => oldPattern(readFileSync(f, "utf8")));
    expect(offenders, "фон шторки — через useBackdropDismiss, см. комментарий в начале файла").toEqual([]);
  });
});
