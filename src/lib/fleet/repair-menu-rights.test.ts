import { describe, expect, it } from "vitest";
import { repairMenuRights } from "./repair-menu-rights";

describe("repairMenuRights", () => {
  it("мастерская правит: оба пункта", () => {
    expect(repairMenuRights({ archived: false, workshopEdit: true, fleetEdit: false })).toEqual({
      canAddRepair: true,
      canRecordWork: true,
    });
  });
  it("диспетчер с одним автопарком: завести ремонт можно, записать выполненную работу — нет", () => {
    expect(repairMenuRights({ archived: false, workshopEdit: false, fleetEdit: true })).toEqual({
      canAddRepair: true,
      canRecordWork: false,
    });
  });
  it("ни того ни другого (или подписка закрыла запись): пунктов нет", () => {
    expect(repairMenuRights({ archived: false, workshopEdit: false, fleetEdit: false })).toEqual({
      canAddRepair: false,
      canRecordWork: false,
    });
  });
  it("архивная или переданная машина: пунктов нет даже у админа", () => {
    expect(repairMenuRights({ archived: true, workshopEdit: true, fleetEdit: true })).toEqual({
      canAddRepair: false,
      canRecordWork: false,
    });
  });
});
