// Сторож: связка фирм (236) — по тексту миграций, без поднятой базы.
//
// Связку пишут только функции базы: предложить — платформа, подтвердить или
// отклонить — собственник своей стороны, разорвать — собственник или платформа.
// Ошибка здесь тихая: новая редакция функции с `auth.uid()` вместо
// `verified_uid()` снова пустит сессию aal1 (пароль без кода при включённом
// факторе) подтверждать связку, а политика на UPDATE/DELETE журнала шагов
// позволит переписать «кто подтвердил» задним числом — ни сборка, ни экран
// этого не покажут. Исполнением это держит scripts/linked-companies-smoke.sql.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = "supabase/migrations";
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const sqlOf = (f: string) => readFileSync(join(DIR, f), "utf8").replace(/--[^\n]*/g, "");
const all = () => files.map(sqlOf).join("\n");

const FUNCTIONS = [
  "propose_company_link",
  "respond_company_link",
  "dissolve_company_link",
  "linked_company_ids",
];

/** Последняя по порядку миграций редакция функции: текст до закрывающего `$…$;`. */
function lastDefinition(name: string): string | null {
  const head = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${name}\\s*\\(`, "gi");
  let found: string | null = null;
  for (const f of files) {
    const sql = sqlOf(f);
    for (const m of sql.matchAll(head)) {
      const rest = sql.slice(m.index);
      const end = /^\s*\$[a-z_]*\$\s*;/im.exec(rest.slice(1));
      found = end ? rest.slice(0, end.index + 1) : rest;
    }
  }
  return found;
}

describe("связка фирм (236)", () => {
  it("каждая функция связки — definer и решает «кто я» через verified_uid()", () => {
    const bad: string[] = [];
    for (const fn of FUNCTIONS) {
      const body = lastDefinition(fn);
      if (!body) {
        bad.push(`${fn}: определение не найдено`);
        continue;
      }
      if (!/security\s+definer/i.test(body)) bad.push(`${fn}: не security definer`);
      if (!/verified_uid\(\)/.test(body)) bad.push(`${fn}: нет verified_uid()`);
      if (/auth\.uid\(\)/.test(body)) bad.push(`${fn}: auth.uid() — сессия aal1 при включённом факторе пройдёт`);
    }
    expect(
      bad,
      `Функция связки фирм без verified_uid(): пароль без второго фактора снова\n` +
        `подтверждает или рвёт связку мимо приложения (197).\n${bad.join("\n")}`,
    ).toEqual([]);
  });

  it("журнал шагов связки — append-only: ни политик, ни прав на update/delete", () => {
    const sql = all();
    const writePolicies = [
      ...sql.matchAll(/create policy "[^"]+"\s+on public\.company_link_events\b[^;]*?for\s+(update|delete|all)\b/gi),
    ].map((m) => m[0]);
    expect(writePolicies, "Журнал связки правится задним числом — это аудит (HGB)").toEqual([]);
    const writeGrants = [
      ...sql.matchAll(/grant\s+[^;]*\b(insert|update|delete|all)\b[^;]*\bon\s+(?:table\s+)?public\.company_link_events\b[^;]*;/gi),
    ].map((m) => m[0]);
    expect(writeGrants, "Писать журнал связки может только функция базы").toEqual([]);
    expect(sql).toMatch(/revoke all on (?:table )?public\.company_link_events from anon, authenticated/i);
  });

  it("таблицу связок пишут только функции: у authenticated только чтение", () => {
    const sql = all();
    expect(sql).toMatch(/revoke all on (?:table )?public\.company_links from anon, authenticated/i);
    const writeGrants = [
      ...sql.matchAll(/grant\s+[^;]*\b(insert|update|delete|all)\b[^;]*\bon\s+(?:table\s+)?public\.company_links\b[^;]*;/gi),
    ].map((m) => m[0]);
    expect(writeGrants).toEqual([]);
  });

  it("функции связки закрыты от public и anon (ловушка default ACL, 187)", () => {
    const sql = all();
    for (const fn of FUNCTIONS) {
      expect(sql, fn).toMatch(
        new RegExp(String.raw`revoke all on function public\.${fn}\([^)]*\) from public, anon\b`, "i"),
      );
    }
  });

  it("связанные фирмы — только по активной связке", () => {
    expect(lastDefinition("linked_company_ids") ?? "").toMatch(/status\s*=\s*'active'/);
  });

  it("связывают только головные фирмы: триггер на таблице связок", () => {
    expect(all()).toMatch(
      /create trigger company_links_heads_only\s+before insert or update[^;]*on public\.company_links\b/i,
    );
    expect(lastDefinition("company_links_heads_only") ?? "").toMatch(/parent_id is null/);
  });
});

// ── 237: журнал передач и передача машины ─────────────────────────────────────
//
// Передача между фирмами создаёт НОВЫЕ строки у получателя и архивирует источник —
// `organization_id` не переписывается нигде (сторож 194 и договорённость с
// «Локациями», п. 4.2). Журнал передач — append-only: по нему возврат находит
// прежнюю карточку, а «Прошлая история» — отрезки; правка задним числом
// переписала бы, где машина была в день штрафа. Исполнением это держит раздел
// «машина» в scripts/linked-companies-smoke.sql.

const TRANSFER_FUNCTIONS = ["vehicle_transfer_preview", "transfer_vehicle_to_company"];
const file237 = files.find((f) => /_237_/.test(f));

describe("передача машины (237)", () => {
  it("миграция 237 на месте", () => {
    expect(file237, "нет файла миграции 237 (журнал передач и передача машины)").toBeTruthy();
  });

  it("функции передачи — definer и решают «кто я» через verified_uid()", () => {
    const bad: string[] = [];
    for (const fn of TRANSFER_FUNCTIONS) {
      const body = lastDefinition(fn);
      if (!body) {
        bad.push(`${fn}: определение не найдено`);
        continue;
      }
      if (!/security\s+definer/i.test(body)) bad.push(`${fn}: не security definer`);
      // 270 пересобирает тела из pg_get_functiondef: там та же настройка пишется «SET search_path TO 'public'».
      if (!/set\s+search_path\s*(?:=|to)\s*'?public'?/i.test(body)) bad.push(`${fn}: нет set search_path = public`);
      if (!/verified_uid\(\)/.test(body)) bad.push(`${fn}: нет verified_uid()`);
      if (/auth\.uid\(\)/.test(body)) bad.push(`${fn}: auth.uid() — сессия aal1 при включённом факторе пройдёт`);
    }
    expect(bad, `Функция передачи без verified_uid() (197):\n${bad.join("\n")}`).toEqual([]);
  });

  it("функции передачи закрыты от public и anon (ловушка default ACL, 187)", () => {
    const sql = all();
    for (const fn of TRANSFER_FUNCTIONS) {
      expect(sql, fn).toMatch(
        new RegExp(String.raw`revoke all on function public\.${fn}\([^)]*\) from public, anon\b`, "i"),
      );
    }
  });

  it("передача не переписывает organization_id: ни одного `update … set organization_id` в 237", () => {
    const sql = file237 ? sqlOf(file237) : "";
    const hits = [...sql.matchAll(/update\s+(?:only\s+)?public\.\w+(?:\s+\w+)?\s+set\s+(?:[^;]*?,\s*)?organization_id\s*=/gi)].map(
      (m) => m[0],
    );
    expect(
      hits,
      "Передача между фирмами создаёт новые строки; смена organization_id — это переезд\n" +
        "между локациями (функции «Локаций», сторож 194), а не передача юрлицу.",
    ).toEqual([]);
  });

  it("журнал передач — append-only: ни политик, ни прав на запись у authenticated", () => {
    const sql = all();
    const writePolicies = [
      ...sql.matchAll(/create policy "[^"]+"\s+on public\.company_transfers\b[^;]*?for\s+(insert|update|delete|all)\b/gi),
    ].map((m) => m[0]);
    expect(writePolicies, "Журнал передач правится задним числом — это аудит (HGB)").toEqual([]);
    const writeGrants = [
      ...sql.matchAll(/grant\s+[^;]*\b(insert|update|delete|all)\b[^;]*\bon\s+(?:table\s+)?public\.company_transfers\b[^;]*;/gi),
    ].map((m) => m[0]);
    expect(writeGrants, "Писать журнал передач может только функция базы").toEqual([]);
    expect(sql).toMatch(/revoke all on (?:table )?public\.company_transfers from anon, authenticated/i);
    expect(sql).toMatch(/grant select on (?:table )?public\.company_transfers to authenticated/i);
  });

  it("журнал передач сразу знает оба вида — 238 не трогает таблицу", () => {
    const sql = file237 ? sqlOf(file237) : "";
    expect(sql).toMatch(/kind\s+text\s+not\s+null\s+check\s*\(\s*kind\s+in\s*\(\s*'vehicle'\s*,\s*'inventory_item'\s*\)\s*\)/i);
  });

  it("ссылки журнала на фирмы — on delete set null: удаление фирмы не стирает журнал другой стороны", () => {
    const sql = file237 ? sqlOf(file237) : "";
    for (const col of ["source_org", "target_org"]) {
      expect(sql, col).toMatch(
        new RegExp(String.raw`${col}\s+uuid\s+references\s+public\.organizations\s*\(id\)\s+on\s+delete\s+set\s+null`, "i"),
      );
    }
  });

  it("источник пробега `transfer` добавлен к прежнему перечню 157, ничего не потеряно", () => {
    const sql = file237 ? sqlOf(file237) : "";
    const check = /vehicle_odometer_entries_source_check\s+check\s*\(\s*source\s+in\s*\(([^)]*)\)/i.exec(sql);
    expect(check, "237 не пересоздаёт проверку источника пробега").not.toBeNull();
    const values = (check?.[1] ?? "").split(",").map((v) => v.trim().replace(/'/g, ""));
    expect(values.sort()).toEqual(["handover", "manual", "monthly_round", "telematics", "transfer"]);
  });
});

// ── 238: передача вещи инвентаря ──────────────────────────────────────────────
//
// Вещь передаётся так же, как машина: новая запись у получателя (или оживление
// прежней по `object_key`), у отправителя — списание с причиной `transferred`,
// журнал вещи пишет `transferred_out` / `transferred_in`. Ошибки здесь тихие:
// проверка причин, пересозданная «по старому списку», сотрёт чужое значение;
// функция без флага `kepwise.inventory_rpc` упрётся в страж 223 только на живой
// базе; «списать как переданную» руками даст вещь, которой нет ни в одной фирме.
// Исполнением это держит раздел «вещь» в scripts/linked-companies-smoke.sql.

const INVENTORY_TRANSFER_FUNCTIONS = ["inventory_transfer_preview", "transfer_inventory_item_to_company"];
const file238 = files.find((f) => /_238_/.test(f));
const sql223 = () => sqlOf(files.find((f) => /_223_/.test(f)) ?? "");

/** Значения проверки `<col> in (…)` из текста: последняя редакция в переданном SQL. */
function checkValues(sql: string, constraint: string, col: string): string[] {
  const re = new RegExp(String.raw`${constraint}\s+check\s*\(([^;]*?)\)\s*;`, "gi");
  let last: string | null = null;
  for (const m of sql.matchAll(re)) last = m[1];
  const inner = last ?? "";
  const list = new RegExp(String.raw`${col}\s+in\s*\(([^)]*)\)`, "i").exec(inner);
  return (list?.[1] ?? "").split(",").map((v) => v.trim().replace(/'/g, "")).filter(Boolean).sort();
}

/** Значения проверки колонки в create table 223: `<col> text … check (… <col> in (…))`. */
function values223(col: string): string[] {
  const m = new RegExp(String.raw`\b${col}\s+in\s*\(([^)]*)\)`, "i").exec(sql223());
  return (m?.[1] ?? "").split(",").map((v) => v.trim().replace(/'/g, "")).filter(Boolean);
}

describe("передача вещи инвентаря (238)", () => {
  it("миграция 238 на месте", () => {
    expect(file238, "нет файла миграции 238 (передача вещи инвентаря)").toBeTruthy();
  });

  it("функции передачи вещи — definer, search_path и verified_uid()", () => {
    const bad: string[] = [];
    for (const fn of INVENTORY_TRANSFER_FUNCTIONS) {
      const body = lastDefinition(fn);
      if (!body) {
        bad.push(`${fn}: определение не найдено`);
        continue;
      }
      if (!/security\s+definer/i.test(body)) bad.push(`${fn}: не security definer`);
      // 270 пересобирает тела из pg_get_functiondef: там та же настройка пишется «SET search_path TO 'public'».
      if (!/set\s+search_path\s*(?:=|to)\s*'?public'?/i.test(body)) bad.push(`${fn}: нет set search_path = public`);
      if (!/verified_uid\(\)/.test(body)) bad.push(`${fn}: нет verified_uid()`);
      if (/auth\.uid\(\)/.test(body)) bad.push(`${fn}: auth.uid() — сессия aal1 при включённом факторе пройдёт`);
    }
    expect(bad, `Функция передачи вещи без verified_uid() (197):\n${bad.join("\n")}`).toEqual([]);
  });

  it("функции передачи вещи закрыты от public и anon (ловушка default ACL, 187)", () => {
    const sql = all();
    for (const fn of INVENTORY_TRANSFER_FUNCTIONS) {
      expect(sql, fn).toMatch(
        new RegExp(String.raw`revoke all on function public\.${fn}\([^)]*\) from public, anon\b`, "i"),
      );
      expect(sql, fn).toMatch(new RegExp(String.raw`grant execute on function public\.${fn}\([^)]*\) to authenticated`, "i"));
    }
  });

  it("передача вещи не переписывает organization_id и не трогает журнал передач", () => {
    const sql = file238 ? sqlOf(file238) : "";
    const hits = [...sql.matchAll(/update\s+(?:only\s+)?public\.\w+(?:\s+\w+)?\s+set\s+(?:[^;]*?,\s*)?organization_id\s*=/gi)].map(
      (m) => m[0],
    );
    expect(hits, "Передача создаёт новые строки; смена organization_id — переезд по локациям (194)").toEqual([]);
    // Переезд по локациям (224) не переопределялся передачей; с 241 его нет вовсе —
    // перенос в другую локацию стал обычным перемещением вещи фирмы.
    const file241 = files.find((f) => /_241_/.test(f));
    expect(file241 ? sqlOf(file241) : "", "241 удаляет переезд по локациям").toMatch(
      /drop\s+function\s+if\s+exists\s+public\.inventory_move_item_to_location\s*\(uuid, uuid, uuid, text\)/i,
    );
    const after241 = files.filter((f) => Number(/_(\d{3})_/.exec(f)?.[1] ?? 0) >= 241).map(sqlOf).join("\n");
    expect(after241, "переезд по локациям вернулся после 241").not.toMatch(
      /create\s+or\s+replace\s+function\s+public\.inventory_move_item_to_location\b/i,
    );
    expect(sql, "238 не меняет таблицу журнала передач").not.toMatch(/alter\s+table\s+(?:if\s+exists\s+)?public\.company_transfers\b/i);
  });

  it("причина списания `transferred` добавлена к перечню 223, ничего не потеряно", () => {
    const sql = file238 ? sqlOf(file238) : "";
    const before = values223("disposal_reason is null or disposal_reason");
    expect(before.length, "перечень причин 223 не найден").toBeGreaterThan(0);
    expect(checkValues(sql, "inventory_items_disposal_reason_check", "disposal_reason")).toEqual(
      [...before, "transferred"].sort(),
    );
  });

  it("события `transferred_out` / `transferred_in` добавлены к перечню 223, ничего не потеряно", () => {
    const sql = file238 ? sqlOf(file238) : "";
    const m = /create table if not exists public\.inventory_events[\s\S]*?kind\s+text\s+not\s+null\s+check\s*\(\s*kind\s+in\s*\(([^)]*)\)/i.exec(
      sql223(),
    );
    const before = (m?.[1] ?? "").split(",").map((v) => v.trim().replace(/'/g, "")).filter(Boolean);
    expect(before.length, "перечень событий 223 не найден").toBeGreaterThan(0);
    expect(checkValues(sql, "inventory_events_kind_check", "kind")).toEqual(
      [...before, "transferred_in", "transferred_out"].sort(),
    );
  });

  it("человек не списывает и не восстанавливает «переданную»: только функция передачи", () => {
    const dispose = lastDefinition("inventory_dispose_item") ?? "";
    expect(dispose, "inventory_dispose_item пропускает причину transferred").toMatch(
      /p_reason\s*=\s*'transferred'[\s\S]*?raise exception 'forbidden'/i,
    );
    const restore = lastDefinition("inventory_restore_item") ?? "";
    expect(restore, "inventory_restore_item оживляет переданную — вещь окажется в двух фирмах").toMatch(
      /disposal_reason\s*=\s*'transferred'[\s\S]*?raise exception '%',\s*'transferred_record_locked:'/i,
    );
  });

  it("«как мяч»: страж на машинах и вещах пускает только функции передачи и удаление фирмы", () => {
    const sql = file238 ? sqlOf(file238) : "";
    expect(sql, "страж на vehicles").toMatch(
      /create trigger company_transfer_lock\s+before update of is_archived or delete on public\.vehicles\b/i,
    );
    expect(sql, "страж на inventory_items").toMatch(
      /create trigger company_transfer_lock\s+before update of status, disposal_reason or delete on public\.inventory_items\b/i,
    );
    for (const fn of ["company_transfer_lock_vehicle", "company_transfer_lock_item"]) {
      const body = lastDefinition(fn) ?? "";
      expect(body, `${fn}: флаг функций передачи`).toMatch(/current_setting\('kepwise\.company_transfer',\s*true\)/);
      expect(body, `${fn}: удаление фирмы целиком`).toMatch(/kepwise\.org_delete/);
      expect(body, `${fn}: отказ с фирмой`).toMatch(/'transferred_record_locked:'/);
    }
    // Флаг ставят обе функции передачи и снимают до выхода — иначе он пережил бы вызов
    // и пустил бы «Вернуть в парк» в той же транзакции.
    for (const fn of ["transfer_vehicle_to_company", "transfer_inventory_item_to_company"]) {
      const body = lastDefinition(fn) ?? "";
      expect(body, fn).toMatch(/set_config\('kepwise\.company_transfer',\s*'on',\s*true\)/);
      expect(body, fn).toMatch(/set_config\('kepwise\.company_transfer',\s*v_prev_flag,\s*true\)/);
    }
  });

  it("у количества каждая передача — свой ключ цепочки", () => {
    const body = lastDefinition("transfer_inventory_item_to_company") ?? "";
    expect(body).toMatch(/v_key\s*:=\s*case\s+when\s+v\.kind\s*=\s*'piece'[\s\S]*?else\s+gen_random_uuid\(\)\s+end/i);
  });

  it("передача пишет состояние вещи под флагом kepwise.inventory_rpc и возвращает его", () => {
    const body = lastDefinition("transfer_inventory_item_to_company") ?? "";
    expect(body).toMatch(/set_config\('kepwise\.inventory_rpc',\s*'on',\s*true\)/);
    expect(body).toMatch(/set_config\('kepwise\.inventory_rpc',\s*v_prev,\s*true\)/);
  });

  it("старая наклейка переданной вещи идёт по журналу передач", () => {
    expect(lastDefinition("inventory_resolve_item") ?? "").toMatch(/company_transfers/);
    // Код наклейки не подменяет id живой записи id старой вещи.
    expect(lastDefinition("inventory_resolve_code") ?? "").toMatch(/\?\s*'item_id'/);
  });

  it("пометку origin = 'transfer' ставят только функции передачи (страж на обеих таблицах)", () => {
    const sql = file238 ? sqlOf(file238) : "";
    for (const table of ["vehicle_inspections", "vehicle_damage_inspections"]) {
      expect(sql, table).toMatch(
        new RegExp(String.raw`create trigger \w+\s+before insert or update[^;]*on public\.${table}\b`, "i"),
      );
    }
    const guard = lastDefinition("transfer_origin_guard") ?? "";
    expect(guard, "страж не должен быть definer: он смотрит current_user").not.toMatch(/security\s+definer/i);
    // Список разрешённых: только владелец функций передачи. Список запрещённых
    // молча пропустил бы любую новую роль.
    expect(guard, "страж пускает по владельцу функций передачи").toMatch(/proowner/);
    expect(guard, "страж — список разрешённых, а не перечень запрещённых ролей").not.toMatch(
      /current_user\s+in\s*\(/i,
    );
  });

  it("передача вещи: права до замков, замки одним запросом по порядку id, гонка номера — свой код", () => {
    const body = lastDefinition("transfer_inventory_item_to_company") ?? "";
    const lockAt = body.search(/for\s+update/i);
    const rightsAt = body.search(/transfer_can_edit\(/);
    expect(rightsAt, "права проверяются до первого замка").toBeGreaterThan(-1);
    expect(rightsAt).toBeLessThan(lockAt);
    expect(body, "источник и позиция Б — одним запросом по порядку id (40P01)").toMatch(
      /order\s+by\s+i\.id\s+for\s+update/i,
    );
    expect(body, "параллельно вставленный свой номер — inventory_number_taken, а не 23505").toMatch(
      /when\s+unique_violation[\s\S]*?inventory_number_taken/i,
    );
  });

  it("возврат не трогает учёт покупки оживающей карточки", () => {
    const body = lastDefinition("transfer_inventory_item_to_company") ?? "";
    const upd = /update public\.inventory_items d\s+set status = 'active'[\s\S]*?where d\.id = v_dest;/i.exec(body)?.[0] ?? "";
    expect(upd, "update оживления не найден").not.toBe("");
    for (const col of ["supplier", "invoice_number", "purchased_on", "unit_cost_net"]) {
      expect(upd, col).not.toMatch(new RegExp(String.raw`\b${col}\s*=`, "i"));
    }
    expect(upd).toMatch(/receipt_path\s*=\s*coalesce\(d\.receipt_path/i);
  });

  it("витрина ассистента ai.inspections отдаёт пометку origin последней колонкой и не прячет перенесённые", () => {
    const sql = all();
    const defs = [...sql.matchAll(/create\s+or\s+replace\s+view\s+ai\.inspections\s+as([\s\S]*?);/gi)];
    const last = defs.at(-1)?.[1] ?? "";
    // Новые колонки — только в конец (216): create or replace view иначе упадёт.
    expect(last, "origin — последняя колонка после fire_extinguisher_due").toMatch(
      /i\.fire_extinguisher_due,\s*i\.origin\s+from\b/i,
    );
    // У только что переданной машины перенесённая строка — единственный срок огнетушителя.
    expect(last, "строки с origin = 'transfer' не фильтруются").not.toMatch(/origin\s*(<>|!=|=)\s*'/);
    expect(last).toMatch(/voided_at\s+is\s+null/);
    expect(sql).toMatch(/grant select on ai\.inspections to ai_reader/i);
  });
});

// ── 243: передача вещи фирмы — по местам ──────────────────────────────────────
//
// После 240 вещи и места на головной, видит и правит их член ЛОКАЦИИ места. Тихие
// ошибки: функция передачи, пересозданная от тела 238, снова кладёт вещь в локацию
// (триггер «только голова» откажет только на живой базе) и спрашивает право членством в
// головной — член одной локации не примет вещь в свою комнату; политика журнала передач
// по членству открывает члену головной передачи из комнат чужих локаций; политика
// снимков импорта без условия по записи отдаёт строки вещей локации тем, кто в ней не
// состоит (R16). Исполнением это держат оба смоука (linked-companies, inventory).

/** Последняя по порядку миграций политика `name` на таблице `table`: её текст. */
function lastPolicy(table: string, name: string): string {
  const re = new RegExp(String.raw`create policy "${name}"\s+on public\.${table}\b[\s\S]*?;\s*\n`, "gi");
  let found = "";
  for (const f of files) for (const m of sqlOf(f).matchAll(re)) found = m[0];
  return found;
}

describe("передача вещи по местам (243)", () => {
  const file243 = files.find((f) => /_243_/.test(f));

  it("миграция 243 на месте", () => {
    expect(file243, "нет файла миграции 243 (передача вещи фирмы)").toBeTruthy();
  });

  it("превью и передача: право по месту, вещь — на головную получателя, свой код места без права", () => {
    for (const fn of INVENTORY_TRANSFER_FUNCTIONS) {
      const body = lastDefinition(fn) ?? "";
      expect(body, `${fn}: право по месту`).toMatch(/inventory_transfer_can_edit\(/);
      expect(body, `${fn}: голова получателя`).toMatch(/inventory_company_of\(p_target\)/);
    }
    const preview = lastDefinition("inventory_transfer_preview") ?? "";
    expect(preview, "место получателя без правки — place_no_right").toMatch(/'place_no_right'/);
    expect(preview, "вещь — по видимости места, а не членству").toMatch(/inventory_visible_place_ids\(\)/);
    expect(preview, "снимок места — полная подпись").toMatch(/inventory_place_label\(v_place_id\)/);
    const transfer = lastDefinition("transfer_inventory_item_to_company") ?? "";
    expect(transfer, "замок фирмы против старта пересчёта").toMatch(/pg_advisory_xact_lock_shared\(hashtextextended\('inventory_counts:'/);
  });

  it("право передачи по месту — членством, без сеанса поддержки и закрыто от клиента", () => {
    const helper = lastDefinition("inventory_transfer_can_edit") ?? "";
    expect(helper).toMatch(/security\s+definer/i);
    expect(helper, "членство — transfer_can_edit (organization_members, без поддержки)").toMatch(/transfer_can_edit\(p\.location_org_id/);
    expect(all()).toMatch(/revoke all on function public\.inventory_transfer_can_edit\(uuid\) from public, anon, authenticated/i);
  });

  it("журнал передач и цепочка: вещи — по видимости вещи, машины — как 237", () => {
    const policy = lastPolicy("company_transfers", "members with module read company transfers");
    expect(policy, "политика вещей — видимость места вещи").toMatch(/inventory_visible_place_ids\(\)/);
    expect(policy, "политика машин — право «Автопарка»").toMatch(/current_user_has_module\(source_org, 'fleet'\)/);
    const chain = lastDefinition("transfer_chain") ?? "";
    expect(chain).toMatch(/inventory_visible_place_ids\(\)/);
    expect(chain).toMatch(/verified_uid\(\)/);
  });

  it("снимки импорта вещей и мест — только по видимости записи (R16), множествами, прочие — как 106", () => {
    const policy = lastPolicy("import_row_snapshots", "import_row_snapshots read");
    expect(policy, "место — множеством видимых мест").toMatch(
      /when 'inventory_places' then\s+record_id in \(select public\.inventory_visible_place_ids\(\)\)/,
    );
    expect(policy, "вещь — по её текущему месту, множеством").toMatch(
      /record_id in \(select i\.id from public\.inventory_items i\s+where i\.place_id in \(select public\.inventory_visible_place_ids\(\)\)\)/,
    );
    expect(policy, "исчезнувшая вещь — по месту из снимка").toMatch(/import_snapshot_item_gone\(record_id\)/);
    expect(policy, "функция на каждую строку со списком видимых мест — тайм-аут на 12 тыс. строк").not.toMatch(
      /import_snapshot_visible/,
    );
    expect(policy, "прежнее условие загрузки на месте").toMatch(/can_use_import_sheet\(r\.organization_id, r\.sheet\)/);
    const gone = lastDefinition("import_snapshot_item_gone") ?? "";
    expect(gone).toMatch(/security\s+definer/i);
    expect(gone, "только наличие вещи, без списка мест").not.toMatch(/inventory_visible_place_ids/);
    const hidden = lastDefinition("import_run_hidden_snapshots") ?? "";
    expect(hidden).toMatch(/verified_uid\(\)/);
    expect(hidden, "видимые места — один раз на вызов").toMatch(/visible as materialized/);
    expect(hidden).not.toMatch(/import_snapshot_visible/);
    expect(all()).toMatch(/revoke all on function public\.import_run_hidden_snapshots\(uuid\) from public, anon/i);
    expect(all()).toMatch(/revoke all on function public\.import_snapshot_item_gone\(uuid\) from public, anon/i);
  });
});
