// Сторож: топливо одно на фирму (230/231) — по тексту миграций, без поднятой базы.
//
// Восемь таблиц данных топлива живут в головной организации, права — уровня компании
// (`fuel_read_company_ids` / `fuel_edit_company_ids`), а триггер `fuel_data_head_only`
// громко отказывает строке с id депо. Ошибка здесь тихая: новая политика по образцу
// старых (`module_org_ids('fuel')`) снова спрячет общее топливо от человека депо, а
// пропавший триггер вернёт «невидимые» заправки в депо — ни сборка, ни экран этого
// сразу не покажут. Исполнением это проверено локально при выпуске 230.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = "supabase/migrations";
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const sqlOf = (f: string) => readFileSync(join(DIR, f), "utf8").replace(/--[^\n]*/g, "");

const FUEL_DATA = [
  "fuel_statements",
  "fuel_transactions",
  "fuel_invoices",
  "fuel_invoice_parts",
  "fuel_prices",
  "fuel_stations",
  "fuel_audit_findings",
  "fuel_audit_settings",
];

/** Последняя редакция каждой политики таблицы: имя → текст create policy. */
function lastPolicies(table: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = new RegExp(String.raw`create policy "([^"]+)"\s+on public\.${table}\b[\s\S]*?;`, "gi");
  const dropRe = new RegExp(String.raw`drop policy (?:if exists )?"([^"]+)" on public\.${table}\b`, "gi");
  for (const f of files) {
    const sql = sqlOf(f);
    const events: Array<{ at: number; run: () => void }> = [];
    for (const m of sql.matchAll(dropRe)) events.push({ at: m.index!, run: () => out.delete(m[1]) });
    for (const m of sql.matchAll(re)) events.push({ at: m.index!, run: () => out.set(m[1], m[0]) });
    events.sort((a, b) => a.at - b.at).forEach((e) => e.run());
  }
  return out;
}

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

describe("топливо одно на фирму (230)", () => {
  it("каждая политика восьми таблиц пускает по правам компании, а не локации", () => {
    const bad: string[] = [];
    for (const t of FUEL_DATA) {
      const pols = lastPolicies(t);
      if (pols.size === 0) bad.push(`${t}: политик нет`);
      for (const [name, text] of pols) {
        if (!/fuel_(read|edit)_company_ids\(\)/.test(text) || /module_org_ids|edit_org_ids|member_org_ids/.test(text)) {
          bad.push(`${t}: «${name}»`);
        }
      }
    }
    expect(
      bad,
      `Политика данных топлива снова смотрит на локацию: человек депо перестанет видеть общее\n` +
        `топливо фирмы. Чтение — fuel_read_company_ids(), запись — fuel_edit_company_ids() (230).\n${bad.join("\n")}`,
    ).toEqual([]);
  });

  it("у находок нет insert-политики, у слагаемых счёта — только чтение", () => {
    expect([...lastPolicies("fuel_audit_findings").values()].some((p) => /for insert/i.test(p))).toBe(false);
    expect([...lastPolicies("fuel_invoice_parts").values()].every((p) => /for select/i.test(p))).toBe(true);
  });

  it("триггер «только голова» стоит на всех восьми таблицах", () => {
    const all = files.map(sqlOf).join("\n");
    const missing = FUEL_DATA.filter(
      (t) =>
        !new RegExp(
          String.raw`create trigger fuel_data_head_only before insert or update of organization_id on public\.${t}\b`,
          "i",
        ).test(all),
    );
    expect(missing, "Без триггера забытый fuelOrgId пишет топливо в депо, где его никто не увидит").toEqual([]);
    expect(lastDefinition("fuel_data_head_only")).toMatch(/parent_id is not null/);
  });

  it("функции записи спрашивают право на компанию", () => {
    for (const fn of ["recalc_fuel_invoice", "apply_fuel_invoice_totals", "delete_fuel_invoice", "delete_fuel_statement"]) {
      const body = lastDefinition(fn) ?? "";
      expect(body, fn).toContain("fuel_edit_company_ids()");
      expect(body, fn).not.toMatch(/current_user_can_edit_module\(v_org,\s*'fuel'\)/);
    }
  });
});

describe("станции без дублей (231)", () => {
  it("страж заправок открывает только station_id и только под флагом слияния", () => {
    const body = lastDefinition("fuel_transactions_guard_update") ?? "";
    expect(body).toMatch(/new\.station_id is distinct from old\.station_id\s+and current_setting\('kepwise\.fuel_station_merge', true\) is distinct from 'on'/);
    for (const col of ["organization_id", "statement_id", "card_number_raw", "occurred_local", "liters", "pump_amount_gross", "created_at"]) {
      expect(body, col).toContain(`new.${col} is distinct from old.${col}`);
    }
  });

  it("флаг слияния ставит только fuel_merge_stations и снимает за собой", () => {
    const setters = files.filter((f) => /set_config\('kepwise\.fuel_station_merge', 'on'/.test(sqlOf(f)));
    expect(setters.every((f) => /_231_/.test(f))).toBe(true);
    const body = lastDefinition("fuel_merge_stations") ?? "";
    expect(body).toContain("set_config('kepwise.fuel_station_merge', 'off', true)");
    expect(body).toContain("fuel_edit_company_ids()");
  });
});
