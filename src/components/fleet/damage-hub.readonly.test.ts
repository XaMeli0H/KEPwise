// R3 / R5 / T7 (/qa 28.09) — экраны, которые говорили не то:
//  R3 — повреждения при подписке «только чтение» советовали «нужно право изменять»
//       человеку, у которого это право есть;
//  R5 — досье машины: право «ДТП и штрафы» на экране бралось в активной локации,
//       а в файле — в локации машины;
//  T7 — история ДТП молча резалась на 50 событиях.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dossierRightsFor } from "@/components/reports/vehicle-dossier-form";

describe("R3: причина «только просмотр» в повреждениях", () => {
  const hub = readFileSync("src/components/fleet/damage-hub.tsx", "utf8");
  const page = readFileSync("src/app/(app)/fleet/[id]/damage/page.tsx", "utf8");
  it("хаб различает подписку и отсутствие права", () => {
    expect(hub).toMatch(/readOnlyReason === 'subscription' \? 'dmgReadOnlySubscription' : 'dmgViewOnlyHint'/);
  });
  it("страница передаёт «подписка», только когда право изменять есть, а запись закрыта", () => {
    const prop = page.slice(page.indexOf("readOnlyReason={"), page.indexOf('"rights"', page.indexOf("readOnlyReason={")));
    expect(prop).toMatch(/!canWrite\(session\)/);
    expect(prop).toMatch(/hasModuleEditRight\(session, "inspection"\)/);
    expect(prop).toMatch(/hasModuleEditRight\(session, "fleet"\)/);
  });
});

describe("R5: права досье на экране — по локации выбранной машины", () => {
  const rights = { head: { incidents: true }, depot: { incidents: false } };
  it("выбранная машина — права её локации", () => {
    expect(dossierRightsFor(rights, "depot")).toEqual({ incidents: false });
    expect(dossierRightsFor(rights, "head")).toEqual({ incidents: true });
  });
  it("локации нет в списке — прав нет (fail-closed)", () => {
    expect(dossierRightsFor(rights, "other")).toEqual({ incidents: false });
  });
  it("машина не выбрана — раздел не прячем, если право есть хоть где-то", () => {
    expect(dossierRightsFor(rights, null)).toEqual({ incidents: true });
    expect(dossierRightsFor({ depot: { incidents: false } }, null)).toEqual({ incidents: false });
  });
  it("страница не берёт право активной локации", () => {
    const page = readFileSync("src/app/(app)/reports/vehicle/page.tsx", "utf8");
    expect(page).toMatch(/vehicleDossierRightsByOrg\(db, session, orgIds\)/);
    expect(page).not.toMatch(/hasModuleAccess\(session, "incidents"\)/);
  });
});

describe("T7: история ДТП не режется молча", () => {
  const page = readFileSync("src/app/(app)/incidents/accidents/[id]/page.tsx", "utf8");
  it("читается до потолка функции базы и говорит, если упёрлась в него", () => {
    expect(page).toMatch(/const ACCIDENT_HISTORY_LIMIT = 200;/);
    expect(page).toMatch(/entityType: "accident", entityId: id \}, ACCIDENT_HISTORY_LIMIT\)/);
    expect(page).toMatch(/events\.length >= ACCIDENT_HISTORY_LIMIT/);
    expect(page).toMatch(/historyShownLatest/);
  });
});
