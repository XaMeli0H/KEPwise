// «Использование машин» — по одной локации всегда (решение владельца 6, 07.10):
// из «Основной» больше не считается вся фирма. Общий вид — следующим шагом.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { usageScope } from "./scope";

const depots = [
  { id: "H", name: "", isHead: true, federal_state: null },
  { id: "S", name: "Süd", isHead: false, federal_state: null },
];

describe("usageScope", () => {
  it("головная с депо — только головная, с пометкой «локация = текущая локация машины»", () => {
    const s = { organization: { id: "H", parent_id: null }, company: { id: "H" }, depots } as unknown as SessionContext;
    expect(usageScope(s)).toEqual({ orgIds: ["H"], multiDepot: true });
  });
  it("депо — только депо", () => {
    const s = { organization: { id: "S", parent_id: "H" }, company: { id: "H" }, depots } as unknown as SessionContext;
    expect(usageScope(s)).toEqual({ orgIds: ["S"], multiDepot: true });
  });
  it("фирма из одной локации — без пометки", () => {
    const s = { organization: { id: "H", parent_id: null }, company: { id: "H" }, depots: [depots[0]] } as unknown as SessionContext;
    expect(usageScope(s)).toEqual({ orgIds: ["H"], multiDepot: false });
  });
  it("загрузчик больше не расширяет головную до фирмы (company_org_ids)", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/fleet-usage/load-server.ts"), "utf8");
    expect(src).not.toContain("company_org_ids");
    expect(src).toContain("usageScope(session)");
  });
});
