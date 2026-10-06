// Сторож «Инвентаря» (спек 2026-10-06-inventory-design.md, § 5 и § 7):
// неизменность закрытого держит база, а не экран.
//
// Протокол пересчёта (Zählliste) уходит Steuerberater и хранится 10 лет
// (§ 257 HGB): отметки, подписи и итог нельзя тихо переписать. Поэтому таблицы
// пересчёта и журнал вещей пишут только функции базы (у клиента — один SELECT),
// а стражи-триггеры держат переходы статусов и обнуление авторов при удалении
// аккаунта. Этот файл читает текст миграций 223/224 без поднятой базы: новая
// таблица без стража, лишний grant или новый переход статуса роняют тест.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

const MIGRATIONS = "supabase/migrations";
const files = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql") && /_(223|224)_/.test(f))
  .sort();

/** Текст миграций 223/224 без комментариев. */
const sql = files
  .map((f) => readFileSync(`${MIGRATIONS}/${f}`, "utf8").replace(/--[^\n]*/g, ""))
  .join("\n");

const ALL_TABLES = [
  "inventory_places",
  "inventory_items",
  "inventory_events",
  "inventory_counts",
  "inventory_count_lines",
  "inventory_count_entries",
  "inventory_count_signatures",
  "inventory_count_report_hashes",
];

/** Пишут только функции базы: у клиента нет ничего, кроме SELECT. */
const SELECT_ONLY = [
  "inventory_events",
  "inventory_count_entries",
  "inventory_count_lines",
  "inventory_count_signatures",
  "inventory_count_report_hashes",
  "inventory_counts",
];

/** Таблицы пересчёта: ссылки на пользователей — по образцу 200 § 7. */
const COUNT_TABLES = [
  "inventory_counts",
  "inventory_count_lines",
  "inventory_count_entries",
  "inventory_count_signatures",
  "inventory_count_report_hashes",
];

/** Колонки вещи, которые меняют только функции базы (или не меняет никто). */
const ITEM_STATE_COLUMNS = [
  "place_id",
  "status",
  "quantity",
  "disposed_on",
  "disposal_reason",
  "kind",
  "organization_id",
  "company_id",
  "number_source",
];

/** Тело `create table public.<t> ( … )` — до закрывающей скобки верхнего уровня. */
function tableBody(table: string): string {
  const re = new RegExp(`create table (?:if not exists )?public\\.${table}\\s*\\(`, "i");
  const m = re.exec(sql);
  if (!m) throw new Error(`нет create table ${table}`);
  let depth = 1;
  let i = m.index + m[0].length;
  const start = i;
  for (; i < sql.length && depth > 0; i++) {
    if (sql[i] === "(") depth++;
    else if (sql[i] === ")") depth--;
  }
  return sql.slice(start, i - 1);
}

/** Тело последней редакции функции: от `create or replace function` до `$$;`. */
function functionBody(name: string): string {
  const re = new RegExp(`create or replace function public\\.${name}\\s*\\(`, "gi");
  let last: RegExpExecArray | null = null;
  for (let m = re.exec(sql); m; m = re.exec(sql)) last = m;
  if (!last) throw new Error(`нет функции ${name}`);
  const rest = sql.slice(last.index);
  const end = /\n\$\$;/.exec(rest);
  return end ? rest.slice(0, end.index) : rest;
}

/** Все grant-выражения, где таблица названа объектом. */
function grantsOn(table: string): string[] {
  return [...sql.matchAll(/grant\s[^;]*?;/gi)]
    .map((m) => m[0].replace(/\s+/g, " "))
    .filter((g) => new RegExp(`\\bon (?:table )?public\\.${table}\\b`, "i").test(g));
}

/** Функции триггеров before update/delete на таблице (кроме общих стражей). */
function guardFunctions(table: string): string[] {
  const re = new RegExp(
    `create trigger \\w+\\s+before [^;]*?\\bon public\\.${table}\\b[^;]*?execute function public\\.(\\w+)\\(\\)`,
    "gi",
  );
  return [...sql.matchAll(re)]
    .map((m) => m[1])
    .filter((f) => f !== "guard_org_change" && f !== "set_updated_at");
}

describe("Инвентарь: миграции на месте", () => {
  it("есть миграция 223", () => {
    expect(files.some((f) => /_223_inventory\.sql$/.test(f)), "нет supabase/migrations/*_223_inventory.sql").toBe(true);
  });
});

describe("Инвентарь: каждая таблица под RLS и стражем 194", () => {
  it.each(ALL_TABLES)("%s: RLS включён", (t) => {
    expect(sql).toMatch(new RegExp(`alter table public\\.${t} enable row level security`, "i"));
  });

  it.each(ALL_TABLES)("%s: zzz_org_change_guard", (t) => {
    expect(sql).toMatch(
      new RegExp(
        `create trigger zzz_org_change_guard before update on public\\.${t}\\s+for each row when \\(old\\.organization_id is distinct from new\\.organization_id\\)\\s+execute function public\\.guard_org_change\\(\\)`,
        "i",
      ),
    );
  });
});

describe("Инвентарь: журнал и пересчёт пишет только база", () => {
  it.each(SELECT_ONLY)("%s: у клиента только SELECT", (t) => {
    const grants = grantsOn(t);
    const toClient = grants.filter((g) => /\bto [^;]*\b(authenticated|anon)\b/i.test(g));
    const writes = toClient.filter((g) => /\b(insert|update|delete|truncate|all)\b/i.test(g.replace(/\bon .*$/i, "")));
    expect(writes, `${t}: право записи у клиента`).toEqual([]);
    expect(toClient.some((g) => /^grant select on public\./i.test(g)), `${t}: нет grant select`).toBe(true);
    expect(sql).toMatch(new RegExp(`revoke all on public\\.${t} from anon, authenticated`, "i"));
  });
});

describe("Инвентарь: вещь", () => {
  const grants = grantsOn("inventory_items").filter((g) => /\bto [^;]*\bauthenticated\b/i.test(g));

  it("права DELETE на вещь нет", () => {
    expect(grants.filter((g) => /\b(delete|all)\b/i.test(g.replace(/\bon .*$/i, "")))).toEqual([]);
  });

  it("UPDATE выдан списком колонок, без места, статуса, количества, списания и вида", () => {
    const updates = grants.filter((g) => /\bupdate\b/i.test(g.replace(/\bon .*$/i, "")));
    expect(updates.length, "нет поштучного grant update").toBeGreaterThan(0);
    for (const g of updates) {
      const cols = /update\s*\(([^)]*)\)/i.exec(g)?.[1];
      expect(cols, `UPDATE на всю таблицу: ${g}`).toBeTruthy();
      const list = cols!.split(",").map((c) => c.trim().toLowerCase());
      const bad = list.filter((c) => ITEM_STATE_COLUMNS.includes(c));
      expect(bad, `колонки состояния в grant update: ${bad.join(", ")}`).toEqual([]);
    }
  });

  it("страж правки: вид неизменен, единица заморожена в открытом пересчёте, списанная заморожена без функции", () => {
    const fns = guardFunctions("inventory_items");
    const body = fns.map(functionBody).join("\n");
    expect(body).toMatch(/new\.kind is distinct from old\.kind/);
    expect(body).toMatch(/new\.company_id is distinct from old\.company_id/);
    expect(body).toMatch(/new\.unit is distinct from old\.unit/);
    expect(body).toContain("'item_in_open_count'");
    expect(body).toContain("'place_other_location'");
    expect(body).toMatch(/current_setting\('kepwise\.inventory_rpc', true\)/);
  });

  it("удаление вещи с историей держит база: журнал и строки закрытого протокола не стираются каскадом", () => {
    const re =
      /create trigger \w+\s+before delete on public\.inventory_items\s+for each row execute function public\.(\w+)\(\)/i;
    const m = re.exec(sql);
    expect(m, "нет before delete стража на inventory_items").toBeTruthy();
    const body = functionBody(m![1]);
    expect(body).toMatch(/current_setting\('kepwise\.org_delete', true\)/);
    expect(body).toMatch(/kind not in \('created', 'edited'\)/);
    expect(body).toMatch(/status <> 'annulled'/);
    expect(body).toMatch(/withdrawn_at is null/);
    expect(body).toMatch(/same_as_line_id is null/);
    expect(body).toContain("'item_has_history'");
  });

  it("номер уникален на фирму вместе со списанными", () => {
    expect(sql).toMatch(
      /create unique index (?:if not exists )?\w+\s+on public\.inventory_items \(company_id, lower\(inventory_number\)\)\s*;/i,
    );
  });
});

describe("Инвентарь: пересчёт", () => {
  const body = guardFunctions("inventory_counts").map(functionBody).join("\n");

  it("страж пересчёта: только counting↔review, review→closed, открытый→annulled", () => {
    const m = /\(old\.status, new\.status\) in \(([^;]*?)\)\s*\)?\s*then/i.exec(body);
    expect(m, "в страже нет списка переходов (old.status, new.status) in (…)").toBeTruthy();
    const pairs = [...m![1].matchAll(/\('(\w+)',\s*'(\w+)'\)/g)].map((p) => `${p[1]}→${p[2]}`).sort();
    expect(pairs).toEqual(
      ["counting→review", "review→counting", "review→closed", "counting→annulled", "review→annulled"].sort(),
    );
  });

  it("закрытый и аннулированный заморожены, удалять нельзя", () => {
    expect(body).toMatch(/old\.status in \('closed', 'annulled'\)/);
    expect(body).toMatch(/tg_op = 'DELETE'/);
  });

  it.each(COUNT_TABLES)("%s: ссылки на auth.users — on delete set null, страж пропускает каскад", (t) => {
    const refs = [...tableBody(t).matchAll(/references auth\.users\s*\(id\)([^,\n]*)/gi)];
    for (const r of refs) {
      expect(r[1], `${t}: ссылка на auth.users без on delete set null`).toMatch(/on delete set null/i);
    }
    if (refs.length > 0) {
      const guards = guardFunctions(t).map(functionBody).join("\n");
      expect(guards, `${t}: у стража нет ветки каскада pg_trigger_depth() > 1`).toMatch(/pg_trigger_depth\(\) > 1/);
    }
  });

  it("хотя бы у пересчёта, отметок и подписей есть ссылки на пользователей (разбор видит их)", () => {
    for (const t of ["inventory_counts", "inventory_count_entries", "inventory_count_signatures"]) {
      expect(tableBody(t)).toMatch(/references auth\.users/i);
    }
  });
});

describe("Инвентарь: файлы", () => {
  it("папка inventory исключена из общего чтения documents", () => {
    const pol = /create policy "org members read their files"[\s\S]*?;/i.exec(sql)?.[0] ?? "";
    expect(pol, "политика «org members read their files» не пересоздана в 223").not.toBe("");
    expect(pol).toMatch(/'inventory'/);
  });

  it("запись в documents/<org>/inventory — только с правкой «Инвентаря»", () => {
    expect(sql).toMatch(/as restrictive\s+for insert to authenticated[\s\S]*?'inventory'[\s\S]*?edit_org_ids\('inventory'\)/i);
  });

  it("подписи пересчёта — только пока пересчёт открыт", () => {
    expect(sql).toMatch(/'inventur'[\s\S]*?status in \('counting', 'review'\)/i);
  });
});
