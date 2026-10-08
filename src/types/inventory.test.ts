import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import {
  COUNT_METHODS, COUNT_STATUSES, DIFFERENCE_REASONS, DISPOSAL_REASONS, ITEM_CATEGORIES,
  ITEM_CONDITIONS, ITEM_KINDS, ITEM_STATUSES, ITEM_UNITS, LINE_RESULTS, MANUAL_DISPOSAL_REASONS,
} from "./inventory";

// Объединения обязаны совпадать с CHECK из миграции 223 — иначе форма предложит
// значение, которое база отклонит (или наоборот).
const sql = readFileSync(
  `supabase/migrations/${readdirSync("supabase/migrations").find((f) => f.includes("_223_inventory"))}`,
  "utf8",
);

function checkList(table: string, column: string): string[] {
  const start = sql.indexOf(`create table if not exists public.${table} (`);
  const end = sql.indexOf("\n);", start);
  const body = sql.slice(start, end);
  const re = new RegExp(`${column} in \\(([^)]*)\\)`);
  const m = re.exec(body);
  if (!m) throw new Error(`CHECK ${table}.${column} не найден`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

describe("типы inventory = CHECK миграции 223", () => {
  it.each([
    ["inventory_items", "kind", ITEM_KINDS],
    ["inventory_items", "category", ITEM_CATEGORIES],
    ["inventory_items", "condition", ITEM_CONDITIONS],
    ["inventory_items", "status", ITEM_STATUSES],
    ["inventory_items", "unit", ITEM_UNITS],
    // Причины, которые человек выбирает сам, — исходный CHECK 223; `transferred` добавила 238.
    ["inventory_items", "disposal_reason", MANUAL_DISPOSAL_REASONS],
    ["inventory_counts", "method", COUNT_METHODS],
    ["inventory_counts", "status", COUNT_STATUSES],
    ["inventory_count_lines", "difference_reason", DIFFERENCE_REASONS],
    ["inventory_count_lines", "result", LINE_RESULTS],
  ] as const)("%s.%s", (table, column, list) => {
    expect([...list]).toEqual(checkList(table, column));
  });
});

describe("причины списания = CHECK миграции 238", () => {
  it("DISPOSAL_REASONS включает «передана в связанную фирму»", () => {
    const sql238 = readFileSync(
      `supabase/migrations/${readdirSync("supabase/migrations").find((f) => f.includes("_238_company_transfers"))}`,
      "utf8",
    );
    const m = /disposal_reason in \(([^)]*)\)/.exec(sql238);
    if (!m) throw new Error("CHECK disposal_reason не найден в 238");
    expect([...DISPOSAL_REASONS]).toEqual([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
  });
});
