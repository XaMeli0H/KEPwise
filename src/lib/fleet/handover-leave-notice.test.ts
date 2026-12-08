import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dfzLeavePath, noticeLeavePath } from "./handover-leave";

// 292 (решения владельца 08.12, №573): акт выдачи закрывает открытый ремонт, и человек
// должен это увидеть на карточке машины, а не искать ремонт в мастерской.
describe("noticeLeavePath — отметка после акта", () => {
  it("ничего не случилось — мастер ведёт как обычно", () => {
    expect(noticeLeavePath("v1", {})).toBeNull();
    expect(noticeLeavePath("v1", { repairsClosed: 0 })).toBeNull();
  });
  it("ремонт закрыт актом — карточка с отметкой", () => {
    expect(noticeLeavePath("v1", { repairsClosed: 2 })).toBe("/fleet/v1?repairClosed=2");
  });
  it("статус удержан — прежняя отметка held", () => {
    expect(noticeLeavePath("v1", { statusHeld: true })).toBe("/fleet/v1?held=1");
  });
  it("DFZ важнее, но отметка о ремонте не теряется", () => {
    expect(dfzLeavePath("v1", { dfzActive: true, repairsClosed: 1 })).toBe("/fleet/v1?dfz=1&repairClosed=1");
    expect(dfzLeavePath("v1", { dfzActive: true })).toBe("/fleet/v1?dfz=1");
  });
});

describe("миграция 292 — договорённости в SQL", () => {
  const dir = join(process.cwd(), "supabase/migrations");
  const file = readdirSync(dir).find((f) => /_292_handover_closes_repair\.sql$/.test(f));
  const sql = file ? readFileSync(join(dir, file), "utf8") : "";

  it("файл есть", () => expect(file).toBeTruthy());
  it("закрываются и новые, и «в работе» ремонты вида repair (№573)", () => {
    expect(sql).toMatch(/x\.kind = 'repair'\s+and x\.status in \('new', 'in_progress'\)/);
  });
  it("закрытие — только при выдаче водителю", () => {
    expect(sql).toMatch(/if h\.to_employee_id is not null then\s+v_closed := public\.repair_close_by_handover/);
  });
  it("функцию закрытия нельзя вызвать с клиента", () => {
    expect(sql).toMatch(/revoke all on function public\.repair_close_by_handover\([^)]*\) from public, anon, authenticated/);
  });
  it("откат акта открывает ремонты обратно и пересчитывает статус", () => {
    expect(sql).toMatch(/closed_by_handover_id = h\.id/);
    expect(sql).toMatch(/repair_sync_vehicle_status\(v\.id, 'handover_reverted', null\)/);
  });
});
