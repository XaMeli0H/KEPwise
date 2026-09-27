import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

/**
 * Удаление выписки и миграция 187 — по исходнику, как fuel-invoices.guard.test.ts.
 * Отказы базы должны доходить до человека причиной, а не общим «Ошибка».
 */
const src = readFileSync("src/lib/actions/fuel-statements.ts", "utf8");
const del = src.slice(src.indexOf("export async function deleteStatement"));

const migDir = "supabase/migrations";
const m187 = readdirSync(migDir).find((f) => /_187_/.test(f));
const sql = m187 ? readFileSync(`${migDir}/${m187}`, "utf8") : "";

describe("fuel-statements: удаление выписки (187)", () => {
  it("счёт кнопкой «Удалить выписку» не удаляется — у него свой откат", () => {
    expect(del).toContain("source_kind");
    expect(del).toContain('"fuelStatementIsInvoice"');
  });

  it("строки, подтверждённые счётом, держат выписку — отказ с причиной", () => {
    expect(del).toContain("fuel_statement_confirmed_by_invoice");
    expect(del).toContain('"fuelStatementConfirmedByInvoice"');
    // Сырой текст базы клиенту не уходит — только код словаря.
    expect(del).not.toMatch(/error:\s*error\.message/);
  });
});

describe("миграция 187: функции security definer", () => {
  it("файл миграции есть", () => {
    expect(m187).toBeTruthy();
  });

  it("recalc_fuel_invoice проверяет право и не удаляет ручной итог", () => {
    const fn = sql.slice(sql.indexOf("function public.recalc_fuel_invoice"), sql.indexOf("revoke all on function public.recalc_fuel_invoice"));
    expect(fn).toContain("current_user_can_edit_module(v_org, 'fuel')");
    expect(fn).toMatch(/if v_source = 'invoice_pdf' then\s+delete from public\.fuel_invoices/);
  });

  it("слагаемые счёта пользователю только на чтение", () => {
    expect(sql).toMatch(/revoke insert, update, delete on public\.fuel_invoice_parts from authenticated/);
  });

  it("account_confined_to_company снята с authenticated", () => {
    expect(sql).toMatch(/revoke all on function public\.account_confined_to_company\(uuid, uuid\) from public, anon, authenticated/);
  });

  it("переезд машины больше не переносит движения склада", () => {
    const fn = sql.slice(sql.indexOf("function public.move_vehicle_to_location"));
    expect(fn).not.toMatch(/update public\.workshop_movements set organization_id = p_target/);
  });
});
