import { describe, it, expect } from "vitest";
import { resolveVehicleStage, stageToFilter } from "./stage";

describe("resolveVehicleStage — приоритет операционка > сервис", () => {
  it("out_of_service → broken даже при просроченном сервисе", () => {
    expect(resolveVehicleStage("out_of_service", "red", true)).toBe("broken");
  });
  it("in_maintenance → in_repair даже при жёлтом сервисе", () => {
    expect(resolveVehicleStage("in_maintenance", "yellow", true)).toBe("in_repair");
  });
  it("доступна + red → service_overdue (независимо от водителя)", () => {
    expect(resolveVehicleStage("active", "red", true)).toBe("service_overdue");
    expect(resolveVehicleStage("at_base", "red", false)).toBe("service_overdue");
  });
  it("доступна + yellow → service_soon (независимо от водителя)", () => {
    expect(resolveVehicleStage("active", "yellow", false)).toBe("service_soon");
    expect(resolveVehicleStage("reserved", "yellow", true)).toBe("service_soon");
  });
  it("есть водитель + green → working (любой доступный статус)", () => {
    expect(resolveVehicleStage("active", "green", true)).toBe("working");
    expect(resolveVehicleStage("at_base", "green", true)).toBe("working");
    expect(resolveVehicleStage("reserved", "green", true)).toBe("working");
  });
  it("нет водителя + green → free (даже при active)", () => {
    expect(resolveVehicleStage("active", "green", false)).toBe("free");
    expect(resolveVehicleStage("at_base", "green", false)).toBe("free");
    expect(resolveVehicleStage("reserved", "green", false)).toBe("free");
  });
});

describe("stageToFilter — две сервисных стадии в один фильтр", () => {
  it("service_soon и service_overdue → service", () => {
    expect(stageToFilter("service_soon")).toBe("service");
    expect(stageToFilter("service_overdue")).toBe("service");
  });
  it("остальные стадии маппятся 1:1", () => {
    expect(stageToFilter("broken")).toBe("broken");
    expect(stageToFilter("in_repair")).toBe("in_repair");
    expect(stageToFilter("working")).toBe("working");
    expect(stageToFilter("free")).toBe("free");
  });
});
