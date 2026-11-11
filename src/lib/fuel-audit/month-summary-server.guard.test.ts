import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Серверная сборка итога месяца — по исходнику: ошибка границы (чужая организация, служебный
 * ключ, чтение без `readAll`) не видна ни типам, ни обычным тестам. Правила — для ЭТОГО файла;
 * у следующего серверного файла итога будут свои.
 */
const src = readFileSync("src/lib/fuel-audit/month-summary-server.ts", "utf8");
const between = (from: string, to: string) => {
  const a = src.indexOf(from);
  expect(a, from).toBeGreaterThanOrEqual(0);
  const b = src.indexOf(to, a + from.length);
  return src.slice(a, b < 0 ? undefined : b);
};

describe("серверная сборка итога месяца", () => {
  it("начинается с server-only и не server action", () => {
    const code = src.split("\n").filter((l) => l.trim() && !l.trim().startsWith("//"));
    expect(code[0]).toBe('import "server-only";');
    expect(src).not.toMatch(/^["']use server["']/m);
  });

  it("читает под RLS сессии: без служебного клиента и select(\"*\")", () => {
    expect(src).not.toContain("createAdminClient(");
    expect(src).not.toContain('select("*")');
    expect(src).toContain('import { createClient } from "@/lib/supabase/server"');
  });

  it("журнал — через readAll с порядком и диапазоном, по голове, только closed/reopened", () => {
    const fn = between("export async function readSnapshotEvents(", "\n}\n");
    expect(fn).toMatch(/readAll<JournalRow>\(\(a, b\) =>/);
    expect(fn).toContain('.eq("organization_id", head)');
    expect(fn).toContain('.in("kind", ["closed", "reopened"])');
    expect(fn).toContain(".in(\"month\", wanted.map(monthDate))");
    expect(fn).toContain('.order("created_at").order("id").range(a, b)');
    expect(fn).toContain("if (error) throw new Error(");
    expect(fn).toContain("const head = fuelOrgId(session)");
  });

  it("растущая таблица — через readAll; справочник сотрудников — пачками по id, а не всей таблицей", () => {
    const tables = [...src.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1]);
    expect(tables).toEqual(["fuel_audit_month_events", "employees"]);
    expect(src.match(/readAll</g)?.length).toBe(1);
    expect(src).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/);
  });

  it("заправки и находки — по голове компании, а не по локации сессии", () => {
    const fn = between("export async function assembleMonthSummary(", "\n}\n");
    expect(fn).toContain("const head = fuelOrgId(session)");
    expect(fn).toContain("getTransactions(head, period)");
    expect(fn).toContain("getFindings(head, period)");
    expect(fn).not.toContain("session.organization.id");
  });

  it("находки месяца — только те, что считает загрузчик; месяц ведёт период", () => {
    const fn = between("export async function assembleMonthSummary(", "\n}\n");
    expect(fn).toContain("new Set(view.input.findings.map((f) => f.id))");
    expect(fn).toContain("monthFindings.filter((f) => ofMonth.has(f.id))");
    expect(fn).toContain('resolvePeriod("month", monthDate(month))');
  });

  it("первая волна — одним Promise.all, машины водителей — от находок", () => {
    const fn = between("export async function assembleMonthSummary(", "\n}\n");
    const wave = between("await Promise.all([", "]);");
    for (const call of ["getTransactions(", "getFindings(", "getAnalytics(", "readSnapshotEvents("]) expect(wave).toContain(call);
    expect(wave).not.toContain("vehiclePeriodDrivers(");
    expect(fn).toContain("findings.map((f) => f.vehicle_id)");
    expect(fn.indexOf("vehiclePeriodDrivers(")).toBeGreaterThan(fn.indexOf("await Promise.all(["));
  });

  it("водители периода читаются строго: сбой не даёт итог без водителей", () => {
    expect(src).toContain("vehiclePeriodDrivers(session, vehicleIds, period, tz, undefined, { strict: true })");
  });

  it("предыдущие месяцы — снимок только у состояния snapshot, остальным null", () => {
    expect(src).toContain('state?.state === "snapshot" ? state.summary : null');
    expect(src).toContain("previousMonths(month, CHAIN_MONTHS)");
  });

  it("ошибка чтения не превращается в пустой список", () => {
    expect(src).not.toMatch(/catch\s*[({]/);
    expect(src).not.toMatch(/error\)?\s*return\s*\[\]/);
  });

  it("загрузчик экрана: справочник сотрудников — по локациям компании и по id, пачками", () => {
    const fn = between("async function loadDirectory(", "\n}\n");
    expect(fn).toContain('.in("organization_id", scope.orgIds).in("id", part).limit(IDS_PER_QUERY)');
    expect(fn).toContain("chunked(employeeIds, IDS_PER_QUERY)");
    expect(fn).toContain("if (error) throw new Error(");
    // подписи машин и карт — тем же чтением, что страница месяца, а не по одной организации
    expect(fn).toContain("getSubjectLabels(session.organization.id,");
  });

  it("загрузчик экрана: гард компании первым, волна одним Promise.all, без служебного ключа в файле", () => {
    const fn = between("export async function loadSummaryScreen(", "\n}\n");
    expect(fn.indexOf("await companyScope(session)")).toBeGreaterThan(0);
    expect(fn.indexOf("await companyScope(session)")).toBeLessThan(fn.indexOf("await Promise.all(["));
    const wave = fn.slice(fn.indexOf("await Promise.all(["), fn.indexOf("]);", fn.indexOf("await Promise.all([")));
    for (const call of ["loadMonthViews(", "readSnapshotEvents(", "loadDirectory(", "getFindings("]) expect(wave).toContain(call);
    expect(fn).toContain("findings ? Promise.resolve(findings)");
    expect(src).not.toContain("createAdminClient(");
  });

  it("загрузчик экрана: находки месяца — те, что считает загрузчик; комментарий — это note находки", () => {
    const fn = between("export async function loadSummaryScreen(", "\n}\n");
    expect(fn).toContain("new Set(view.input.findings.map((f) => f.id))");
    expect(fn).toContain("comment: f.note");
    expect(fn).toContain("scope.orgIds.length > 1");
  });
});
