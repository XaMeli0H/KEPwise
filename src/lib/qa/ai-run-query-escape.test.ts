// Сторож 239: запрос ассистента не должен снова пропускать юникод-экранирование.
//
// 08.10 финальное ревью «Связанных фирм» нашло: `U&"!0073et_config" UESCAPE '!'`
// проходил текстовый фильтр `ai.run_query`, и через подмену `request.jwt.claims`
// витрины `ai.*` отдавали данные чужой фирмы. Ошибка тихая: ни сборка, ни экран её
// не покажут — следующая правка функции «по телу из 112» вернёт дыру молча.
// Поэтому последняя редакция `ai.run_query` обязана держать оба слоя 239.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = "supabase/migrations";
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();

function lastRunQuery(): string {
  let found = "";
  const head = /create\s+or\s+replace\s+function\s+ai\.run_query\s*\(/gi;
  for (const f of files) {
    const sql = readFileSync(join(DIR, f), "utf8").replace(/--[^\n]*/g, "");
    for (const m of sql.matchAll(head)) {
      const rest = sql.slice(m.index);
      const end = rest.indexOf("$$;", rest.indexOf("$$") + 2);
      found = rest.slice(0, end + 3);
    }
  }
  return found;
}

describe("ai.run_query держит фикс 239", () => {
  const body = lastRunQuery();
  it("последняя редакция найдена", () => {
    expect(body.length).toBeGreaterThan(100);
  });
  it("отклоняет юникод-экранирование и исполнение SQL из строки", () => {
    expect(body).toMatch(/uescape/i);
    expect(body).toMatch(/\\mu&/i);
    expect(body).toMatch(/_to_xml/);
    expect(body).toMatch(/ts_stat/);
  });
  it("не даёт читать настройки и прятать имена за комментарием", () => {
    expect(body).toMatch(/current_setting\|/);
    expect(body).toMatch(/\/\\\*/);
  });
  it("сверяет ЯВНЫЙ список настроек до и после запроса", () => {
    // pg_settings пользовательских переменных не показывает — сверка по нему пуста.
    expect(body).not.toMatch(/from\s+pg_settings/i);
    expect(body).toMatch(/query_changed_settings/);
    for (const name of ["request.jwt.claims", "request.jwt.claim.sub", "kepwise.company_transfer", "kepwise.org_delete", "kepwise.inventory_rpc"]) {
      expect(body).toContain(`'${name}'`);
    }
  });
  it("в списке — каждый флаг kepwise.*, который ставит база", () => {
    const flags = new Set<string>();
    for (const f of files) {
      const sql = readFileSync(join(DIR, f), "utf8");
      for (const m of sql.matchAll(/set_config\('(kepwise\.[a-z_]+)'/g)) flags.add(m[1]);
    }
    const missing = [...flags].filter((name) => !body.includes(`'${name}'`));
    expect(missing).toEqual([]);
  });
});
