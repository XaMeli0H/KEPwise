import { describe, expect, it } from "vitest";
import type { ServicePlanItem, ServicePointSnapshot, VehicleServicePoint } from "@/types/database";
import { resetChoices, revertDecision } from "./reset-plan";

const item = (id: string, over: Partial<ServicePlanItem> = {}): ServicePlanItem => ({
  id,
  company_id: "c",
  make: "Mercedes-Benz",
  model: "Sprinter",
  make_key: "mercedesbenz",
  model_key: "sprinter",
  title: id,
  title_key: id,
  icon: "wrench" as ServicePlanItem["icon"],
  year_from: null,
  year_to: null,
  interval_km: 30000,
  interval_months: null,
  archived_at: null,
  created_at: "",
  updated_at: "",
  ...over,
});
const point = (item_id: string, odo: number | null, over: Partial<VehicleServicePoint> = {}): VehicleServicePoint => ({
  company_id: "c",
  vehicle_id: "v1",
  item_id,
  last_done_odometer: odo,
  last_done_on: null,
  set_by_repair_id: null,
  skipped_at: null,
  skip_reason: "",
  created_at: "",
  updated_at: "",
  ...over,
});
const vehicle = { id: "v1", make: "Mercedes-Benz", model: "Sprinter", year: 2020, current_odometer: 100000 };

describe("resetChoices", () => {
  it("overdue item goes before a far one", () => {
    const res = resetChoices(
      [item("far"), item("overdue")],
      [point("far", 95000), point("overdue", 60000)],
      vehicle,
      "2026-10-11",
    );
    expect(res.map((r) => r.item.id)).toEqual(["overdue", "far"]);
    expect(res[0].due.kmLeft).toBe(-10000);
  });
  it("archived and non-matching items are not offered", () => {
    const res = resetChoices(
      [item("a", { archived_at: "2026-01-01" }), item("b", { model_key: "ducato" }), item("c")],
      [],
      vehicle,
      "2026-10-11",
    );
    expect(res.map((r) => r.item.id)).toEqual(["c"]);
    expect(res[0].due.state).toBe("not_set");
  });
  it("close item (yellow) goes before a far one and an unset one", () => {
    const res = resetChoices(
      [item("unset"), item("far"), item("soon")],
      [point("far", 99000), point("soon", 72000)],
      vehicle,
      "2026-10-11",
    );
    expect(res[0].item.id).toBe("soon");
  });
});

describe("revertDecision", () => {
  const snap: ServicePointSnapshot = {
    existed: true,
    last_done_odometer: 50000,
    last_done_on: "2026-01-01",
    set_by_repair_id: null,
    skipped_at: null,
    skip_reason: "",
  };
  const reset = { repair_id: "A", point_before: snap };
  it("reverts when the point is still set by this repair", () => {
    expect(revertDecision(reset, point("i", 90000, { set_by_repair_id: "A" }))).toEqual({ revert: true });
  });
  it("skips a point moved by a later repair", () => {
    expect(revertDecision(reset, point("i", 95000, { set_by_repair_id: "B" }))).toEqual({
      revert: false,
      why: "moved_by_other",
    });
  });
  it("skips a point edited by hand (set_by_repair_id cleared)", () => {
    expect(revertDecision(reset, point("i", 95000))).toEqual({ revert: false, why: "moved_by_other" });
  });
  it("reports a missing point", () => {
    expect(revertDecision(reset, null)).toEqual({ revert: false, why: "point_missing" });
  });
});
