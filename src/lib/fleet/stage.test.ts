import { describe, it, expect } from "vitest";
import { isServiceOverdue, resolveVehicleStage, serviceOverdueBesideStage, stageToFilter } from "./stage";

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

describe("stageToFilter — три плитки без остатка (владелец 20.10)", () => {
  it("сломана и на ремонте → «дефект», водитель не важен", () => {
    expect(stageToFilter("broken", true)).toBe("defect");
    expect(stageToFilter("in_repair", false)).toBe("defect");
  });
  it("сервисные стадии решаются по водителю, как working/free", () => {
    expect(stageToFilter("service_soon", true)).toBe("working");
    expect(stageToFilter("service_overdue", false)).toBe("free");
  });
  it("working и free — 1:1 с водителем", () => {
    expect(stageToFilter("working", true)).toBe("working");
    expect(stageToFilter("free", false)).toBe("free");
  });
});

describe("первое ТО ещё не внесено", () => {
  // Прод, 23.09: у машины из импорта пробега `last_service_odometer` = 0, база
  // считает `0 + интервал − 149 441` и честно отдаёт 'red' — машина, которой ТО
  // ни разу не делали, стояла в парке «Просрочен сервис». Пока базы нет, про
  // сервис сказать нечего: то же правило, что у счётчика «до ТО» (22.09).
  it("красное и жёлтое здоровье не превращаются в сервисную стадию", () => {
    expect(resolveVehicleStage("active", "red", true, false)).toBe("working");
    expect(resolveVehicleStage("at_base", "yellow", false, false)).toBe("free");
  });
  it("поломка и ремонт важнее — они от ТО не зависят", () => {
    expect(resolveVehicleStage("out_of_service", "red", true, false)).toBe("broken");
    expect(resolveVehicleStage("in_maintenance", "red", false, false)).toBe("in_repair");
  });
  it("внесли первое ТО — сервисная стадия работает как прежде", () => {
    expect(resolveVehicleStage("active", "red", true, true)).toBe("service_overdue");
    expect(resolveVehicleStage("active", "yellow", true, true)).toBe("service_soon");
  });
  it("вызов без четвёртого аргумента ведёт себя как раньше", () => {
    expect(resolveVehicleStage("active", "red", true)).toBe("service_overdue");
  });
});

// Владелец 24.11: просрочка ТО должна быть видна всегда — и у машины в ремонте.
describe("просроченный сервис независимо от метки стадии", () => {
  it("isServiceOverdue — красный сигнал при внесённом первом ТО", () => {
    expect(isServiceOverdue("red", true)).toBe(true);
    expect(isServiceOverdue("yellow", true)).toBe(false);
    expect(isServiceOverdue("green", true)).toBe(false);
    // Первое ТО не внесено — про сервис сказать нечего (173).
    expect(isServiceOverdue("red", false)).toBe(false);
  });

  it("вторая пометка нужна только там, где метка стадии про сервис молчит", () => {
    expect(serviceOverdueBesideStage("in_maintenance", "red", true)).toBe(true);
    expect(serviceOverdueBesideStage("out_of_service", "red", true)).toBe(true);
    // У доступной машины метка стадии сама «Просрочен сервис» — дубль не нужен.
    expect(serviceOverdueBesideStage("active", "red", true)).toBe(false);
    expect(resolveVehicleStage("active", "red", true, true)).toBe("service_overdue");
    expect(serviceOverdueBesideStage("in_maintenance", "yellow", true)).toBe(false);
    expect(serviceOverdueBesideStage("in_maintenance", "red", false)).toBe(false);
  });
});
