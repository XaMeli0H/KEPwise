import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

/**
 * Пересчёт аудита топлива «включая закрытые месяцы» обходит заморозку закрытых месяцев
 * (решение 11 спека 2026-10-11): по нынешним порогам он может открыть месяц, который фирма
 * закрыла. Поэтому режим дан только платформе. Сторож читает исходник — тот же приём, что в
 * fuel-reset.guard.test.ts: забытый гард не виден ни в типах, ни в обычных тестах.
 */
const read = (path: string) => readFileSync(path, "utf8");
const platform = read("src/lib/actions/platform.ts");
const audit = read("src/lib/actions/fuel-audit.ts");
const findings = read("src/lib/fuel-audit/findings-server.ts");

function fn(src: string, name: string): string {
  const from = src.indexOf(`export async function ${name}(`);
  expect(from, name).toBeGreaterThanOrEqual(0);
  const end = src.indexOf("\n}\n", from);
  return src.slice(from, end < 0 ? undefined : end);
}

describe("пересчёт «включая закрытые» — только платформа", () => {
  it("действие закрыто платформенным гардом до любого чтения", () => {
    const body = fn(platform, "recomputeAuditIncludingClosed");
    const guard = body.indexOf("await requirePlatform()");
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(body.indexOf("createAdminClient()"));
    expect(guard).toBeLessThan(body.indexOf("recomputeFindings("));
    expect(body).toContain("includeFrozen: true");
    // След в журнале доступа платформы: кто и какой фирме пересчитал.
    expect(body).toContain("platform_access_log");
    // Под головой компании, при любом исходе прохода, с проверкой результата вставки.
    expect(body).toContain("const head = await headOrgId(admin, org.id as string);");
    expect(body).toContain("organization_id: head,");
    const fin = body.slice(body.indexOf("} finally {"));
    expect(body.indexOf("} finally {")).toBeGreaterThan(body.indexOf("recomputeFindings("));
    expect(fin).toContain("platform_access_log");
    expect(fin).toContain('.select("id")');
    expect(fin).toContain("logErr || !logged?.length");
    expect(fin).toContain("outcome");
  });

  it("у действия фирмы режима нет: без параметров, закрытые месяцы пропускает", () => {
    const body = fn(audit, "recomputeAuditNow");
    expect(body).toMatch(/^export async function recomputeAuditNow\(\): Promise/);
    expect(body).toContain("skipClosed: true");
    expect(audit).not.toContain("includeFrozen");
    expect(audit).not.toContain("includeClosed");
  });

  it("«Повторить»: половины переписанных заправок идут вторым проходом БЕЗ skipClosed — с проверкой «открыть снова»", () => {
    const body = fn(audit, "recomputeAuditNow");
    const tx = body.indexOf("await recomputeTransactions(");
    const open = body.indexOf("skipClosed: true");
    const touched = body.indexOf("await recomputeFindings(orgId, session.organization.timezone, { halves: tx.halves })");
    expect(tx).toBeGreaterThan(0);
    expect(open).toBeGreaterThan(tx);
    expect(touched).toBeGreaterThan(open);
    // Ничего не переписано — второго прохода нет.
    expect(body).toContain("if (tx.halves.length > 0)");
    const server = read("src/lib/fuel-audit/recompute-server.ts");
    expect(server).toContain("halves: updatedHalves(changed)");
  });

  it("тихий пересчёт режим наружу не отдаёт", () => {
    const quiet = fn(findings, "recomputeFindingsQuietly");
    expect(quiet).toContain('Omit<RecomputeFindingsOpts, "includeFrozen">');
    expect(quiet).not.toContain("includeFrozen:");
  });

  it("обход заморозки включает один файл — платформенный", () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) && !e.name.includes(".test.") ? [`${dir}/${e.name}`] : []);
    const users = walk("src").filter((f) => /includeFrozen:\s*true/.test(read(f)));
    expect(users).toEqual(["src/lib/actions/platform.ts"]);
  });
});
