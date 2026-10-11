// Сторож витрин ассистента: каждая вью схемы `ai` создаётся с security_barrier.
//
// Без барьера планировщик вправе выполнить условие из запроса ассистента РАНЬШЕ отбора по
// фирме внутри вью — и чужая строка утечёт кодом ошибки (деление на ноль, приведение типа).
// Миграция 255 поставила барьер на все 25 витрин разом. Но опция живёт в определении вью:
// `drop view` + `create view` и даже `create or replace view` без `with (security_barrier =
// true)` её снимают, молча. Витрины пересоздаются постоянно (у некоторых по четыре редакции).
//
// Правило: в любой миграции после 255 `create [or replace] view ai.<имя>` пишется с
// `with (security_barrier = true)`.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = "supabase/migrations";
const SINCE = "20261012120000_255_workshop_tails.sql";

describe("витрины ai.* создаются с security_barrier", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();

  it("миграция 255 на месте и ставит барьер циклом", () => {
    expect(files).toContain(SINCE);
    expect(readFileSync(join(DIR, SINCE), "utf8")).toMatch(/alter view ai\.%I set \(security_barrier = true\)/);
  });

  it("после 255 ни одна вью ai не создаётся без барьера", () => {
    const naked: string[] = [];
    for (const file of files.filter((f) => f >= SINCE)) {
      const sql = readFileSync(join(DIR, file), "utf8").replace(/--[^\n]*/g, "");
      for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?view\s+ai\.([a-z_]+)([^;]*?)\bas\b/gi)) {
        if (!/with\s*\(\s*security_barrier\s*=\s*true\s*\)/i.test(m[2])) naked.push(`${file}: ai.${m[1]}`);
      }
    }
    expect(
      naked,
      "Вью схемы ai создана без `with (security_barrier = true)`: условие из запроса ассистента сможет " +
        "выполниться раньше отбора по фирме. Добавь опцию в create view (create or replace её тоже снимает).",
    ).toEqual([]);
  });
});
