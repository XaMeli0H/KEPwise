import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * «Подробнее» и «Указать машину» (спек 2026-10-06, B1/B3) — по исходнику: служебный клиент
 * обходит RLS, и забытый фильтр компании или гард не видны ни в типах, ни в обычных тестах.
 */
const read = (p: string) => readFileSync(p, "utf8");
const between = (src: string, from: string, to: string) => {
  const a = src.indexOf(from);
  expect(a, from).toBeGreaterThanOrEqual(0);
  const b = src.indexOf(to, a + from.length);
  return src.slice(a, b < 0 ? undefined : b);
};

const server = read("src/lib/fuel-audit/finding-details-server.ts");
const actions = read("src/lib/actions/fuel-audit.ts");
const core = read("src/lib/fuel-audit/override-server.ts");

describe("служебный клиент — только после гарда и только в пределах компании", () => {
  it("companyScope: гард чтения раньше createAdminClient, компания — из сессии", () => {
    const fn = between(server, "export async function companyScope(", "\n}\n");
    expect(fn.indexOf("requireFuelRead(session)")).toBeGreaterThan(0);
    expect(fn.indexOf("requireFuelRead(session)")).toBeLessThan(fn.indexOf("createAdminClient()"));
    expect(fn).toContain("s.company?.id");
  });

  it("каждый запрос служебным клиентом ограничен локациями компании", () => {
    const chains = [...server.matchAll(/scope\.db\.from\("([a-z_]+)"\)([\s\S]*?)(?=;|\.from\()/g)];
    expect(chains.length).toBeGreaterThanOrEqual(6);
    for (const [, table, chain] of chains) {
      expect(chain, table).toContain('.in("organization_id", scope.orgIds)');
    }
    // createAdminClient — ровно в одном месте: внутри companyScope.
    expect(server.match(/createAdminClient\(\)/g)?.length).toBe(1);
  });

  it("данные топлива — сессией и под fuelOrgId, а не служебным клиентом", () => {
    expect(server).not.toMatch(/scope\.db\.from\("fuel_(transactions|audit_findings|stations)"\)/);
    expect(between(server, "export async function readFinding(", "\n}\n")).toContain("fuelOrgId(session)");
    expect(between(server, "export async function readFindingRows(", "\n}\n")).toContain("fuelOrgId(session)");
  });
});

describe("действия аудита", () => {
  it("«Подробнее» — гард просмотра; привязка и отмена — гард записи первой строкой", () => {
    expect(between(actions, "export async function getFindingDetails(", "\n}\n")).toContain("requireFuelRead(session)");
    for (const fn of ["export async function assignFindingVehicle(", "export async function undoFindingAssignment("]) {
      const body = between(actions, fn, "\n}\n");
      expect(body.indexOf("await requireFuelEdit()"), fn).toBeGreaterThan(0);
      expect(body, fn).toContain("writeVehicleOverride(session, fuelOrgId(session),");
    }
  });

  it("привязка берёт строки, найденные сервером в находке, а не id от клиента как есть", () => {
    const assign = between(actions, "export async function assignFindingVehicle(", "\n}\n");
    expect(assign).toContain("readFindingRows(session, finding)");
    expect(assign).toContain("chosen.every((id) => free.has(id))");
    expect(assign).toContain("companyFleetOn(session, earliest)");
    const undo = between(actions, "export async function undoFindingAssignment(", "\n}\n");
    expect(undo).toContain("inBatch(row, only)");
  });

  it("сердцевина записи — не server action (иначе её позвали бы из браузера в обход гарда)", () => {
    expect(core).not.toMatch(/^["']use server["']/m);
    expect(core).toContain('import "server-only"');
    // Запись проверяет результат и журналирует каждую строку.
    expect(core).toMatch(/\.update\(patch\)[\s\S]{0,400}\.select\("id"\)/);
    expect(core).toContain('"vehicle_overridden"');
    expect(core).toContain('"vehicle_override_cleared"');
  });
});
