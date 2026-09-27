// Журнал команд KEPgeo виден по депо, как карта, и едет за машиной при
// переезде (решение владельца 28.09, миграция 199).
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const MIGRATIONS = "supabase/migrations";
const allSql = () =>
  readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync(`${MIGRATIONS}/${f}`, "utf8"))
    .join("\n");

describe("журнал команд KEPgeo — по депо", () => {
  it("вкладка «Журнал» читает только активную организацию", () => {
    const src = readFileSync("src/lib/actions/kepgeo-journal.ts", "utf8");
    expect(src).toMatch(/const orgId = session\.organization\.id;/);
    expect(src).toMatch(/\.from\("kepgeo_command_log"\)[\s\S]*?\.eq\("organization_id", orgId\)/);
    // Компания (parent) — только для флага KEPgeo, не для выборки строк.
    expect(src).not.toMatch(/\.eq\("organization_id", connOrgId\)/);
  });

  it("команда машины пишется в организацию её точки (депо машины)", () => {
    const src = readFileSync("src/lib/telematics/kepgeo-guard.ts", "utf8");
    expect(src).toMatch(/\.from\("kepgeo_command_log"\)[\s\S]*?organization_id: ctx\.row\.organization_id/);
  });

  it("переезд машины переносит её строки журнала (триггер на vehicles, 199)", () => {
    const sql = allSql();
    expect(sql).toMatch(/create trigger vehicles_move_kepgeo_journal\s+after update of organization_id on public\.vehicles/);
    expect(sql).toMatch(/function public\.vehicles_move_kepgeo_journal\(\)[\s\S]*?security definer[\s\S]*?update public\.kepgeo_command_log\s+set organization_id = new\.organization_id\s+where vehicle_id = new\.id/);
  });

  it("append-only журнала не ослаблен: смена организации напрямую по-прежнему отказ", () => {
    const sql = allSql();
    // Последнее определение функции-стража — с проверкой organization_id и дверью только для каскадов.
    const defs = sql.split("create or replace function public.kepgeo_command_log_append_only()");
    const last = defs[defs.length - 1];
    expect(last).toMatch(/pg_trigger_depth\(\) > 1/);
    expect(last).toMatch(/new\.organization_id is distinct from old\.organization_id/);
  });
});
