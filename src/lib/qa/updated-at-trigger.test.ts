import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

// Правило AGENTS.md: `updated_at` — только триггером set_updated_at(). Ночной
// аудит 27.09 (INFRA L12) нашёл четыре таблицы с колонкой без триггера — она
// показывала время вставки вместо последней правки. Сторож читает миграции:
// у каждой таблицы, где появилась колонка updated_at, должен быть триггер.
const dir = "supabase/migrations";
const sql = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(`${dir}/${f}`, "utf8").replace(/--.*$/gm, ""))
  .join("\n");

function tablesWithUpdatedAt(): Set<string> {
  const out = new Set<string>();
  // create table [if not exists] public.x ( ... ); — тело до закрывающей «);» верхнего уровня.
  const create = /create table (?:if not exists )?(?:public\.)?"?(\w+)"?\s*\(/gi;
  for (let m = create.exec(sql); m; m = create.exec(sql)) {
    let depth = 1;
    let i = create.lastIndex;
    for (; i < sql.length && depth > 0; i++) {
      if (sql[i] === "(") depth++;
      else if (sql[i] === ")") depth--;
    }
    if (/\bupdated_at\b/i.test(sql.slice(create.lastIndex, i))) out.add(m[1].toLowerCase());
  }
  const alter = /alter table (?:if exists )?(?:only )?(?:public\.)?"?(\w+)"?[^;]*add column (?:if not exists )?updated_at\b/gi;
  for (let m = alter.exec(sql); m; m = alter.exec(sql)) out.add(m[1].toLowerCase());
  return out;
}

function tablesWithTrigger(): Set<string> {
  const out = new Set<string>();
  const trig = /create (?:or replace )?trigger\s+\w+\s+before update(?: of [^;]*?)? on (?:public\.)?"?(\w+)"?[^;]*?execute (?:function|procedure) (?:public\.)?set_updated_at\(\)/gi;
  for (let m = trig.exec(sql); m; m = trig.exec(sql)) out.add(m[1].toLowerCase());
  return out;
}

describe("updated_at ведёт триггер", () => {
  it("у каждой таблицы с колонкой updated_at есть триггер set_updated_at", () => {
    const withTrigger = tablesWithTrigger();
    const missing = [...tablesWithUpdatedAt()].filter((t) => !withTrigger.has(t)).sort();
    expect(
      missing,
      "Колонка updated_at без триггера set_updated_at() показывает время вставки, а не правки. " +
        "Добавь в новой миграции: create trigger <t>_set_updated_at before update on public.<t> " +
        "for each row execute function public.set_updated_at();",
    ).toEqual([]);
  });

  it("четыре таблицы из аудита 27.09 под триггером", () => {
    const withTrigger = tablesWithTrigger();
    for (const t of ["fuel_card_pins", "organization_secrets", "platform_secrets", "platform_ai_models"]) {
      expect(withTrigger.has(t), t).toBe(true);
    }
  });
});
