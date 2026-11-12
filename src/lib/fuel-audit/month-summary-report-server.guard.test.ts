import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Данные полного отчёта PDF (блоки 8–9) — по исходнику: граница организации, постраничное
 * чтение журнала и «сбой — исключение» не видны ни типам, ни тестам поведения.
 */
const src = readFileSync("src/lib/fuel-audit/month-summary-report-server.ts", "utf8");

describe("данные полного отчёта к итогу месяца", () => {
  it("server-only, не server action, без служебного клиента, select(\"*\") и записи", () => {
    const code = src.split("\n").filter((l) => l.trim() && !l.trim().startsWith("//"));
    expect(code[0]).toBe('import "server-only";');
    expect(src).not.toMatch(/^["']use server["']/m);
    expect(src).not.toContain("createAdminClient(");
    expect(src).not.toContain('select("*")');
    expect(src).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/);
  });

  it("журнал месяца — readAll с порядком и диапазоном, по голове компании и этому месяцу; ошибка — исключение", () => {
    expect([...src.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1])).toEqual(["fuel_audit_month_events"]);
    expect(src).toMatch(/readAll<FuelAuditMonthEvent>\(\(a, b\) =>/);
    expect(src).toContain('.eq("organization_id", head)');
    expect(src).toContain('.eq("month", monthDate(month))');
    expect(src).toContain('.order("created_at").order("id").range(a, b)');
    expect(src).toContain("if (journal.error) throw new Error(");
    expect(src).toContain("const head = fuelOrgId(session)");
  });

  it("заправки и водители — по голове, водители строго; находки — ровно те, что считает загрузчик месяца", () => {
    expect(src).toContain("getTransactions(head, period)");
    expect(src).toContain("vehiclePeriodDrivers(session, vehicleIds, period, tz, undefined, { strict: true })");
    expect(src).toContain("new Set(view.input.findings.map((f) => f.id))");
    expect(src).toContain('resolvePeriod("month", monthDate(month))');
  });

  it("справочник и имена — теми же функциями, что итог и экран; ошибки не глотаются", () => {
    expect(src).toContain("loadDirectory(session, scope, {");
    expect(src).toContain("actorNames(session.organization.id,");
    expect(src).toContain("companyScope(session)");
    expect(src).not.toMatch(/catch\s*[({]/);
  });
});
