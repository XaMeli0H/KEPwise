// Сторож против `.delete()` без проверки результата.
//
// Отказ политики RLS на удаление — не ошибка, а НОЛЬ строк со статусом 204.
// Код без `.select()` после `.delete()` не отличает «удалил» от «не удалил»,
// идёт дальше и пишет в журнал событие о том, чего не произошло. Первый прогон
// 11.09 подтвердил: откат после сбоя в дозаполнении осмотра молча оставлял
// строку, и осмотр застревал навсегда.
//
// Правило: `.delete()` в серверном действии заканчивается `.select("id")` и
// проверкой на пустой результат. Образцы — `vehicle-handover-actions.ts`,
// `marktzugang.ts`, `employment.ts` (`deleteEmploymentPeriod`).
//
// Долг зафиксирован в `qa/delete-without-select-debt.txt`; расти ему нельзя.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ACTIONS = "src/lib/actions";

function deletesWithoutSelect(): string[] {
  const hits: string[] = [];
  const seen = new Map<string, number>();
  for (const file of readdirSync(ACTIONS).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    const path = join(ACTIONS, file);
    const src = readFileSync(path, "utf8");
    for (const m of src.matchAll(/\.from\(\s*"([a-z_]+)"\s*\)((?:(?!\.from\()[\s\S])*?)(?=;|\.from\()/g)) {
      const [, table, chain] = m;
      if (!/\.delete\(\s*\)/.test(chain)) continue;
      if (/\.select\(/.test(chain)) continue;
      const n = (seen.get(`${path}:${table}`) ?? 0) + 1;
      seen.set(`${path}:${table}`, n);
      hits.push(`${path}:${table}#${n}`);
    }
  }
  return hits.sort();
}

const debt = readFileSync("qa/delete-without-select-debt.txt", "utf8")
  .split("\n").map((l) => l.trim()).filter(Boolean).sort();

describe("удаление проверяет свой результат", () => {
  it("новых .delete() без .select() не появилось", () => {
    const added = deletesWithoutSelect().filter((h) => !debt.includes(h));
    expect(
      added,
      `.delete() без .select(): отказ политики вернёт ноль строк без ошибки, и код этого не заметит.\n` +
        `Добавь .select("id") и проверку на пустой результат.\nНовые места:\n${added.join("\n")}`,
    ).toEqual([]);
  });

  it("список долга не устарел", () => {
    const current = deletesWithoutSelect();
    const stale = debt.filter((d) => !current.includes(d));
    expect(stale, `Убери из qa/delete-without-select-debt.txt:\n${stale.join("\n")}`).toEqual([]);
  });
});
