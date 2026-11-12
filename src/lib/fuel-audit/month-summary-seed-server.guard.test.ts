import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Итог месяца для засева (OPEN 36) — по исходнику. Выборки разделены на «с клиентом» (без гарда,
 * для засева со служебным клиентом) и обёртки под сессией. Типы не заметят, если страница или
 * действие начнут звать вариант без гарда, или если обёртка потеряет гард первой строкой.
 */
const read = (f: string) => readFileSync(f, "utf8");
const body = (src: string, from: string) => {
  const a = src.indexOf(from);
  expect(a, from).toBeGreaterThanOrEqual(0);
  const b = src.indexOf("\n}\n", a);
  return src.slice(a, b < 0 ? undefined : b);
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}
const sources = [...files("src"), ...files("scripts")].map((f) => ({ f, src: read(f) }));
const users = (needle: RegExp) => sources.filter(({ src }) => needle.test(src)).map(({ f }) => f).sort();

describe("обёртки под сессией сохраняют гард", () => {
  it("getAnalytics: гард «Топливо» — первой строкой, до области компании и расчёта", () => {
    const fn = body(read("src/lib/fuel-audit/analytics-query.ts"), "export async function getAnalytics(");
    const firstStatement = fn.slice(fn.indexOf("{\n") + 2).split("\n").find((l) => l.trim() && !l.trim().startsWith("//"));
    expect(firstStatement?.trim()).toBe("const s = requireFuelRead(session);");
    expect(fn.indexOf("requireFuelRead(session)")).toBeLessThan(fn.indexOf("companyScope(s)"));
    expect(fn.indexOf("companyScope(s)")).toBeLessThan(fn.indexOf("getAnalyticsWith("));
    // Голова и точка зрения — из сессии, а не из параметров.
    expect(fn).toContain("head: fuelOrgId(s)");
    expect(fn).toContain("here: s.organization.id");
  });

  it("getFindings приводит id к голове и отдаёт чтение getFindingsWith тем же клиентом сессии", () => {
    const fn = body(read("src/lib/fuel-audit/findings-query.ts"), "export async function getFindings(");
    expect(fn).toContain("Promise.all([createClient(), fuelHeadOf(orgId)])");
    expect(fn).toContain("return getFindingsWith(supabase, head, period);");
  });
});

describe("варианты без гарда — только засеву", () => {
  it("засевной вход итога зовут только засевы демо и учебных данных", () => {
    expect(users(/(from |import\()"[^"]*\/month-summary-seed-server"/)).toEqual([
      "scripts/seed-fuel-months.ts",
      "src/lib/demo/seed-fuel.ts",
    ]);
  });

  it("getAnalyticsWith и getFindingsWith — только в своём файле и в засевном входе", () => {
    expect(users(/getAnalyticsWith\(/)).toEqual([
      "src/lib/fuel-audit/analytics-query.ts",
      "src/lib/fuel-audit/month-summary-seed-server.ts",
    ]);
    expect(users(/getFindingsWith\(/)).toEqual([
      "src/lib/fuel-audit/findings-query.ts",
      "src/lib/fuel-audit/month-summary-seed-server.ts",
    ]);
  });

  it("засевной вход ничего не пишет и читает тем же расчётом, что приложение", () => {
    const src = read("src/lib/fuel-audit/month-summary-seed-server.ts");
    expect(src).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/);
    expect(src).toContain("buildMonthSummary(");
    expect(src).toContain("analyticsForSummary(analytics)");
    expect(src).toContain("vehiclePeriodDrivers(null, vehicleIds, period, tz, scope, { strict: true })");
    // В журнал — только то, что прочитает экран.
    expect(src).toContain("parseSummary(await assembleSeedMonthSummary(");
  });
});
