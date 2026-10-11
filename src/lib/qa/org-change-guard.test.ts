import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

// Миграция 194: строку нельзя унести в другую организацию прямым UPDATE.
// С 175/177 одна учётная запись состоит в двух компаниях, а политики UPDATE
// проверяют «старая строка моя» и «новая строка моя» — но не «та же фирма».
// Член фирм A и B переносил машину A в B одним запросом к PostgREST. Страж —
// триггер zzz_org_change_guard (функция guard_org_change) на КАЖДОЙ таблице
// с колонкой organization_id. Этот тест читает миграции по порядку и не даёт
// новой таблице с organization_id появиться без него.
//
// Исключения — только с причиной. Добавлять сюда таблицу можно, лишь если код
// приложения законно меняет её organization_id пользовательским клиентом.
const EXEMPT: Record<string, string> = {
  presence:
    "одна строка «где я сейчас» на человека (ключ user_id): /api/track делает upsert " +
    "пользовательским клиентом, и человек из двух фирм переносит СВОЮ строку при переключении; " +
    "политика «presence update own» пускает только в фирму, где он состоит",
};

const dir = "supabase/migrations";
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(`${dir}/${f}`, "utf8").replace(/--.*$/gm, ""));

const ident = String.raw`(?:public\.)?"?(\w+)"?`;

type State = { orgTables: Set<string>; guarded: Set<string> };

function scan(): State {
  const orgTables = new Set<string>();
  const guarded = new Set<string>();
  // Все события одного файла — в порядке появления в тексте.
  const patterns: Array<[RegExp, (m: RegExpExecArray, sql: string, re: RegExp) => void]> = [
    [
      new RegExp(String.raw`create table (?:if not exists )?${ident}\s*\(`, "gi"),
      (m, sql, re) => {
        let depth = 1;
        let i = re.lastIndex;
        for (; i < sql.length && depth > 0; i++) {
          if (sql[i] === "(") depth++;
          else if (sql[i] === ")") depth--;
        }
        const body = sql.slice(re.lastIndex, i);
        if (/(^|[,(\s])"?organization_id"?\s+uuid\b/i.test(body)) orgTables.add(m[1].toLowerCase());
      },
    ],
    [
      new RegExp(String.raw`alter table (?:if exists )?(?:only )?${ident}[^;]*?add column (?:if not exists )?"?organization_id"?\b`, "gi"),
      (m) => orgTables.add(m[1].toLowerCase()),
    ],
    [
      // 246: колонка ушла (мастерская переехала на company_id) — стеречь больше нечего.
      new RegExp(String.raw`alter table (?:if exists )?(?:only )?${ident}[^;]*?drop column (?:if exists )?"?organization_id"?\b`, "gi"),
      (m) => {
        orgTables.delete(m[1].toLowerCase());
        guarded.delete(m[1].toLowerCase());
      },
    ],
    [
      new RegExp(String.raw`alter table (?:if exists )?(?:only )?${ident}\s+rename to "?(\w+)"?`, "gi"),
      (m) => {
        const [from, to] = [m[1].toLowerCase(), m[2].toLowerCase()];
        for (const s of [orgTables, guarded]) {
          if (s.delete(from)) s.add(to);
        }
      },
    ],
    [
      new RegExp(String.raw`drop table (?:if exists )?${ident}`, "gi"),
      (m) => {
        orgTables.delete(m[1].toLowerCase());
        guarded.delete(m[1].toLowerCase());
      },
    ],
    [
      new RegExp(String.raw`create (?:or replace )?trigger\s+zzz_org_change_guard\s+before update\b[^;]*?\bon ${ident}[^;]*?execute (?:function|procedure) (?:public\.)?guard_org_change\(\)`, "gi"),
      (m) => guarded.add(m[1].toLowerCase()),
    ],
    [
      // «drop … ; create …» идут парой — удаление учитываем, создание вернёт.
      new RegExp(String.raw`drop trigger (?:if exists )?zzz_org_change_guard on ${ident}`, "gi"),
      (m) => guarded.delete(m[1].toLowerCase()),
    ],
  ];
  for (const sql of files) {
    const events: Array<{ at: number; run: () => void }> = [];
    for (const [re, handle] of patterns) {
      re.lastIndex = 0;
      for (let m = re.exec(sql); m; m = re.exec(sql)) {
        const match = m;
        const end = re.lastIndex;
        events.push({
          at: match.index,
          run: () => {
            const local = new RegExp(re.source, re.flags);
            local.lastIndex = end;
            handle(match, sql, local);
          },
        });
      }
    }
    events.sort((a, b) => a.at - b.at).forEach((e) => e.run());
  }
  return { orgTables, guarded };
}

describe("смена organization_id под стражем (194)", () => {
  const { orgTables, guarded } = scan();

  it("у каждой таблицы с organization_id есть триггер zzz_org_change_guard", () => {
    const missing = [...orgTables].filter((t) => !guarded.has(t) && !(t in EXEMPT)).sort();
    expect(
      missing,
      "Таблица с organization_id без стража: член двух компаний прямым UPDATE унесёт строку " +
        "в другую фирму. Добавь в своей миграции:\n" +
        "  create trigger zzz_org_change_guard before update on public.<t>\n" +
        "    for each row when (old.organization_id is distinct from new.organization_id)\n" +
        "    execute function public.guard_org_change();\n" +
        "Законный переезд — только security definer (move_*_to_location), он стражу не мешает.",
    ).toEqual([]);
  });

  it("исключения — реальные таблицы без стража", () => {
    for (const t of Object.keys(EXEMPT)) {
      expect(orgTables.has(t), `${t} больше нет среди таблиц с organization_id — убери исключение`).toBe(true);
      expect(guarded.has(t), `${t} под стражем — исключение лишнее`).toBe(false);
    }
  });

  it("таблицы из находки 27.09 и из 186/187/189/191 под стражем", () => {
    for (const t of [
      "vehicles",
      "vehicle_odometer_entries",
      "sick_leaves",
      "sick_leave_certificates",
      "vehicle_inspections",
      "employees",
      "fuel_cards",
      "organization_members",
    ]) {
      expect(guarded.has(t), t).toBe(true);
    }
  });

  it("разбор миграций видит все таблицы, а не пустое множество", () => {
    // Снимок локальной базы 27.09 после 194: 92 таблицы с organization_id.
    expect(orgTables.size).toBeGreaterThanOrEqual(92);
  });
});
