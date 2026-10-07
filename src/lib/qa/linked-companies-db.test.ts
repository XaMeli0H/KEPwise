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
      if (!/set\s+search_path\s*=\s*public/i.test(body)) bad.push(`${fn}: нет set search_path = public`);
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
