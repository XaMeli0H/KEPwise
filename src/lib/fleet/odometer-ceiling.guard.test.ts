import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { MAX_ODOMETER } from "./odometer-point";
import { parseCan } from "@/lib/telematics/can";

/**
 * Стык ночных волн 27.09: потолок пробега один на приложение (`MAX_ODOMETER`), а ремонт
 * и CAN держали свой — 5 000 000. Показание, которое форма пробега отвергла бы, проходило
 * через ремонт или шину и поднимало пробег машины навсегда.
 */
describe("один потолок пробега", () => {
  it("ремонт и CAN берут MAX_ODOMETER, а не своё число", () => {
    for (const f of ["src/lib/actions/maintenance.ts", "src/lib/telematics/can.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toContain("MAX_ODOMETER");
      expect(src, f).not.toMatch(/5_000_000|5000000/);
    }
  });

  it("CAN отбрасывает пробег выше потолка и принимает на потолке", () => {
    expect(parseCan({ odometerKm: MAX_ODOMETER + 1 })?.odometerKm).toBeUndefined();
    expect(parseCan({ odometerKm: MAX_ODOMETER })?.odometerKm).toBe(MAX_ODOMETER);
  });

  it("мёртвый модуль правил передачи со своим потолком удалён", () => {
    expect(existsSync("src/lib/fleet/handover-rules.ts")).toBe(false);
  });
});
