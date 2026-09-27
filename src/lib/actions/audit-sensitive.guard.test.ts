import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { sickDatesChangedPayload } from "@/lib/personnel/sick-leave";
import { changedModuleKeys } from "@/lib/audit/access-payload";

/**
 * Стык ночных волн 27.09: `audit_log` читает любой активный член фирмы (116; политика —
 * решение владельца). Значит, в журнал не идут даты болезни (ст. 9 DSGVO), полные наборы
 * прав и адреса почты, а стирание по ст. 17 снимает след больничных человека.
 */
const personnel = readFileSync("src/lib/actions/personnel.ts", "utf8");
const team = readFileSync("src/lib/actions/team.ts", "utf8");
const erase = readFileSync("src/lib/actions/employee-data.ts", "utf8");

describe("больничный в журнале — без дат", () => {
  it("dates_changed пишет только названия изменённых полей", () => {
    expect(
      sickDatesChangedPayload("e1", { starts_on: "2026-09-01", ends_on: null }, { starts_on: "2026-09-02", ends_on: null }),
    ).toEqual({ employee_id: "e1", fields: ["starts_on"] });
    expect(
      sickDatesChangedPayload("e1", { starts_on: "2026-09-01", ends_on: "2026-09-03" }, { starts_on: "2026-09-01", ends_on: "2026-09-05" }),
    ).toEqual({ employee_id: "e1", fields: ["ends_on"] });
    const p = JSON.stringify(sickDatesChangedPayload("e1", null, { starts_on: "2026-09-02", ends_on: "2026-09-04" }));
    expect(p).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("ни одна запись sick_leave в personnel.ts не кладёт даты в payload", () => {
    const blocks = personnel.split('entityType: "sick_leave"').slice(1).map((b) => b.slice(0, b.indexOf("});")));
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) {
      expect(b).not.toMatch(/starts_on:|ends_on:|before:/);
    }
  });

  it("стирание по ст. 17 снимает строки журнала sick_leave этого человека служебным ключом", () => {
    expect(erase).toMatch(/admin\s*\.from\("audit_log"\)\s*\.delete\(\)/);
    expect(erase).toContain('.eq("entity_type", "sick_leave")');
    expect(erase).toContain('.eq("payload->>employee_id", employeeId)');
  });
});

describe("доступы в журнале — только названия модулей", () => {
  it("changedModuleKeys: выдан, снят, сменён; неизменные не попадают", () => {
    expect(changedModuleKeys({ fleet: "edit", hr: "view", fuel: "view" }, { fleet: "view", fuel: "view", cards: "edit" })).toEqual([
      "cards",
      "fleet",
      "hr",
    ]);
    expect(changedModuleKeys(null, {})).toEqual([]);
  });

  it("access_changed не пишет полные before/after, почта не попадает никуда", () => {
    const at = team.indexOf('"access_changed"');
    const call = team.slice(at, team.indexOf("});", at));
    expect(call).toContain("changedModuleKeys(cur, next)");
    expect(call).not.toMatch(/before:|after:/);
    expect(team).toContain('auditAccess(session, "login_email_changed", userId);');
    expect(team).not.toMatch(/auditAccess\([^)]*email\s*[:,}]/);
  });
});
