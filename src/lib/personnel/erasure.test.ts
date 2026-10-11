// Сторож стирания по ст. 17 DSGVO (ночной аудит 27.09).
//
// H2:    ссылки на сотрудника с `on delete restrict` (ведомости инструктажа,
//        штрафы, ДТП, акты) обязаны держать строку — иначе удаление упиралось
//        в ключ, и «Удалить безвозвратно» кончалось «Ошибка» без стирания.
//        Журналы с `on delete set null` (передачи топливных карт, «кто сдал»
//        машину) — тоже: удаление человека портило бы доказательство.
// S3-M3: обезличивание пропускало `employees.email` (178). Каждая колонка
//        `employees` обязана быть решена: вычищается или остаётся с причиной.
// M1:    больничные при обезличивании удаляются функцией с отметкой, иначе
//        триггер журнала (186) записывал даты болезни стёртого человека.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EMPLOYEE_COLUMNS_KEPT_ON_ERASURE,
  ERASURE_KEEP_REFS,
  erasedEmployeePatch,
  mustKeepEmployeeRow,
} from "./erasure";

const DIR = "supabase/migrations";
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const sql = files.map((f) => readFileSync(join(DIR, f), "utf8"));

/** Все внешние ключи на employees: таблица.колонка → правило удаления. */
function employeeRefs(): Map<string, string> {
  const refs = new Map<string, string>();
  for (const text of sql) {
    let table = "";
    for (const line of text.split("\n")) {
      const code = line.replace(/--.*$/, "");
      const t = /(?:create table|alter table)\s+(?:if (?:not )?exists\s+)?(?:only\s+)?public\.(\w+)/i.exec(code);
      if (t) table = t[1];
      const m = /(?:add column\s+(?:if not exists\s+)?)?(\w+)\s+uuid[^,]*references\s+public\.employees\s*\(id\)(?:\s+on delete\s+(restrict|cascade|set null))?/i.exec(code);
      if (m && table) refs.set(`${table}.${m[1]}`, (m[2] ?? "no action").toLowerCase());
    }
  }
  return refs;
}

/** Колонки employees по миграциям: create table + add column − drop column. */
function employeeColumns(): Set<string> {
  const cols = new Set<string>();
  for (const text of sql) {
    const create = /create table public\.employees \(([\s\S]*?)\n\);/.exec(text);
    if (create) {
      for (const line of create[1].split("\n")) {
        const m = /^\s+(\w+)\s+\w/.exec(line.replace(/--.*$/, ""));
        if (m && !/^(constraint|primary|unique|check|foreign)$/i.test(m[1])) cols.add(m[1]);
      }
    }
    for (const stmt of text.split(";")) {
      if (!/alter table\s+(?:if exists\s+)?public\.employees\b/i.test(stmt)) continue;
      const code = stmt.replace(/--.*$/gm, "");
      for (const m of code.matchAll(/add column\s+(?:if not exists\s+)?(\w+)/gi)) cols.add(m[1]);
      for (const m of code.matchAll(/drop column\s+(?:if exists\s+)?(\w+)/gi)) cols.delete(m[1]);
    }
  }
  return cols;
}

describe("что держит строку сотрудника (H2)", () => {
  it("каждая ссылка on delete restrict — в ERASURE_KEEP_REFS", () => {
    const keep = new Set(ERASURE_KEEP_REFS.map((r) => `${r.table}.${r.column}`));
    const restrict = [...employeeRefs()].filter(([, rule]) => rule === "restrict" || rule === "no action").map(([k]) => k);
    expect(restrict.length).toBeGreaterThan(5);
    expect(restrict.filter((k) => !keep.has(k)), "новая restrict-ссылка на employees — добавь её в ERASURE_KEEP_REFS").toEqual([]);
  });

  it("ведомости инструктажа и журнал передач карт держат строку", () => {
    const keep = ERASURE_KEEP_REFS.map((r) => `${r.table}.${r.column}`);
    expect(keep).toEqual(
      expect.arrayContaining([
        "staff_briefing_participants.employee_id",
        "staff_briefings.hire_employee_id",
        "fuel_card_handovers.employee_id",
        "vehicle_handovers.from_employee_id",
      ]),
    );
    // И каждая из них реально ссылается на employees (опечатка в имени = счёт по пустоте).
    const refs = employeeRefs();
    for (const k of keep) expect(refs.has(k), k).toBe(true);
  });

  it("любая ссылка — обезличивание вместо удаления", () => {
    expect(mustKeepEmployeeRow([0, 0, null, undefined])).toBe(false);
    expect(mustKeepEmployeeRow([0, 1])).toBe(true);
  });
});

describe("обезличивание вычищает личное (S3-M3)", () => {
  it("каждая колонка employees решена: вычищается или остаётся с причиной", () => {
    const scrubbed = new Set(Object.keys(erasedEmployeePatch("u", "2026-09-27T00:00:00Z")));
    const kept = new Set<string>(EMPLOYEE_COLUMNS_KEPT_ON_ERASURE);
    const cols = employeeColumns();
    expect(cols.size).toBeGreaterThan(30);
    const undecided = [...cols].filter((c) => !scrubbed.has(c) && !kept.has(c));
    expect(undecided, "новая колонка employees — реши в erasure.ts, стирать её по ст. 17 или нет").toEqual([]);
    for (const c of scrubbed) expect(kept.has(c), `${c} и вычищается, и остаётся`).toBe(false);
  });

  it("почта, номера и фото уходят", () => {
    const p = erasedEmployeePatch("u", "now");
    expect(p).toMatchObject({ email: "", phone: "", iban: "", tax_id: "", photo_path: null, user_id: null });
  });
});

describe("обезличивание удаляет дочерние строки явно (215, 214)", () => {
  const code = readFileSync("src/lib/actions/employee-data.ts", "utf8");

  it("в явном списке дочерних таблиц — отпуск по годам", () => {
    const list = /for \(const table of \[([^\]]*)\] as const\)/.exec(code)?.[1] ?? "";
    expect(list).toContain('"employee_vacation_years"');
    expect(list).toContain('"employee_documents"');
  });

  it("Schwerbehinderung удаляется служебным ключом с проверкой результата, до обезличивания строки", () => {
    expect(code).toMatch(/admin\s*\.from\("employee_hr_health"\)\s*\.delete\(\)[\s\S]{0,160}\.select\("id"\)/);
    const health = code.indexOf('.from("employee_hr_health")\n      .delete()');
    const scrub = code.indexOf("erasedEmployeePatch(session.userId");
    expect(health).toBeGreaterThan(0);
    expect(health).toBeLessThan(scrub);
  });

  it("дни курьера FLEX (245) удаляются служебным ключом с проверкой результата, до обезличивания строки", () => {
    // Заметки дня — свободный текст о человеке. У authenticated права delete на
    // таблицу нет (история), каскад срабатывает только при удалении строки —
    // без явного шага обезличивание оставило бы их целиком.
    expect(code).toMatch(/admin\s*\.from\("courier_day_entries"\)\s*\.delete\(\)[\s\S]{0,160}\.select\("id"\)/);
    const days = code.indexOf('.from("courier_day_entries")\n      .delete()');
    const scrub = code.indexOf("erasedEmployeePatch(session.userId");
    expect(days).toBeGreaterThan(0);
    expect(days).toBeLessThan(scrub);
    expect(code).toMatch(/if \(courierErr\) return \{ ok: false, error: explainDbError\(courierErr\) \};/);
  });

  it("новые поля анкеты вычищаются", () => {
    expect(erasedEmployeePatch("u", "now")).toMatchObject({
      address_street: "",
      address_postal_code: "",
      address_city: "",
      birth_name: "",
      birth_place: "",
      gender: null,
      nationality: null,
    });
  });
});

describe("больничные при стирании — без дат в журнале (M1)", () => {
  const code = readFileSync("src/lib/actions/employee-data.ts", "utf8");
  const m186 = readFileSync(join(DIR, files.find((f) => f.includes("_186_"))!), "utf8");

  it("обезличивание удаляет больничные функцией с отметкой dsgvo_erase, а не прямым delete", () => {
    expect(code).toMatch(/rpc\("sick_leaves_delete_quiet"[\s\S]{0,200}p_reason: "dsgvo_erase"/);
    expect(code).not.toMatch(/"sick_leaves"[^\n]*\] as const/);
  });

  it("триггер журнала пропускает отметку стирания, функция — только служебному ключу", () => {
    expect(m186).toMatch(/if v_mode = 'dsgvo_erase' then\s+return old;/);
    expect(m186).toMatch(/revoke all on function public\.sick_leaves_delete_quiet\([^)]*\) from public, anon, authenticated;/);
    expect(m186).toMatch(/grant execute on function public\.sick_leaves_delete_quiet\([^)]*\) to service_role;/);
  });
});

describe("стирание доходит до чата фирмы (202, Р10)", () => {
  const code = readFileSync("src/lib/actions/employee-data.ts", "utf8");
  const m202 = readFileSync(join(DIR, files.find((f) => f.includes("_202_"))!), "utf8");

  it("стирание сотрудника с аккаунтом зовёт chat_erase_user по его user_id и убирает файлы из бакета chat", () => {
    expect(code).toMatch(/if \(employee\.user_id\) \{[\s\S]{0,1200}rpc\("chat_erase_user",[\s\S]{0,120}p_user: employee\.user_id/);
    expect(code).toMatch(/storage\.from\(STORAGE_BUCKETS\.chat\)\.remove\(/);
    // Компания — головная из базы, без запасного id локации (B2).
    expect(code).toMatch(/const companyId = \(empOrg\.parent_id as string \| null\) \?\? \(empOrg\.id as string\);/);
    expect(code).not.toMatch(/session\.company\?\.id \?\? orgId;\s+const \{ data: chatPaths/);
  });

  it("вызов — до удаления или обезличивания строки: иначе user_id уже null", () => {
    const erase = code.indexOf('rpc("chat_erase_user"');
    const scrub = code.indexOf("erasedEmployeePatch(session.userId");
    const del = code.indexOf('.from("employees")\n      .delete()');
    expect(erase).toBeGreaterThan(0);
    expect(erase).toBeLessThan(scrub);
    expect(erase).toBeLessThan(del);
  });

  it("функция в базе делает надгробия erasure, снимает автора и вложения, доступна серверу", () => {
    expect(m202).toMatch(/create or replace function public\.chat_erase_user\(p_company uuid, p_user uuid\)/);
    expect(m202).toMatch(/set body = null, attachment_count = 0,[\s\S]{0,200}delete_kind = 'erasure',\s+author_id = null/);
    expect(m202).toMatch(/delete from public\.company_chat_attachments ca\s+using public\.company_chat_messages m/);
    // Журнал действий содержимого не хранит вовсе (решение владельца 28.09).
    expect(m202).not.toMatch(/previous_body|previous_attachments/);
    expect(m202).toMatch(/grant execute on function public\.chat_erase_user\(uuid, uuid\) to authenticated, service_role;/);
    expect(m202).toMatch(/o\.id = p_company and o\.parent_id is null\) then\s+raise exception 'not_a_company'/);
    expect(m202).toMatch(/set deleted_by = null\s+where organization_id = p_company and deleted_by = p_user/);
  });
});
