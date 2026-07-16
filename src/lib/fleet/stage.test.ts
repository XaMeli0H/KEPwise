import { describe, it, expect } from "vitest";
import { resolveVehicleStage, stageToFilter } from "./stage";

describe("resolveVehicleStage — приоритет операционка > сервис", () => {
  it("out_of_service → broken даже при просроченном сервисе", () => {
    expect(resolveVehicleStage("out_of_service", "red")).toBe("broken");
  });
  it("in_maintenance → in_repair даже при жёлтом сервисе", () => {
    expect(resolveVehicleStage("in_maintenance", "yellow")).toBe("in_repair");
  });
  it("доступна + red → service_overdue", () => {
    expect(resolveVehicleStage("active", "red")).toBe("service_overdue");
    expect(resolveVehicleStage("at_base", "red")).toBe("service_overdue");
  });
  it("доступна + yellow → service_soon", () => {
    expect(resolveVehicleStage("active", "yellow")).toBe("service_soon");
    expect(resolveVehicleStage("reserved", "yellow")).toBe("service_soon");
  });
  it("active + green → working", () => {
    expect(resolveVehicleStage("active", "green")).toBe("working");
  });
  it("at_base / reserved + green → free", () => {
    expect(resolveVehicleStage("at_base", "green")).toBe("free");
    expect(resolveVehicleStage("reserved", "green")).toBe("free");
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
