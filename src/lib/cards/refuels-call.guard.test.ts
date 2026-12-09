// Сторож: каждый вызов `fuel_card_refuels` из кода передаёт либо предел строк, либо окно дат.
//
// Функция 230 без `p_limit` требует окно не длиннее квартала и иначе кидает `bad_window`.
// 09.12.2026 (v0.135.0) предел убрали ради «Показать все» — и у ВСЕХ карт пропал блок
// «Заправки»: отказ уходил только в console.error, а карточка честно писала «в выписках
// этой карты нет». Ни тип, ни тест этого не видели.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/lib/cards/query.ts", "utf8");

/** Аргумент-объект каждого вызова `companyCardRefuels(…)` / `cardRefuelsOf(…)`. */
function callOptions(): string[] {
  const out: string[] = [];
  const re = /(?:companyCardRefuels|cardRefuelsOf)\(supabase,\s*\w+,\s*(\{[^}]*\})/g;
  for (const m of src.matchAll(re)) out.push(m[1]);
  return out;
}

describe("fuel_card_refuels: предел или окно", () => {
  it("вызовы найдены", () => {
    expect(callOptions().length).toBeGreaterThanOrEqual(4);
  });

  it("каждый вызов передаёт limit или from+to", () => {
    const bad = callOptions().filter((o) => !/\blimit\b/.test(o) && !(/\bfrom\b/.test(o) && /\bto\b/.test(o)));
    expect(bad, "вызов без предела и без окна — функция откажет bad_window, карточка покажет пусто").toEqual([]);
  });
});
